// IPC handlers. Only channels on the allowlist can be registered.
import { BrowserWindow, dialog, ipcMain, screen, shell } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { ALLOWED_INVOKE_CHANNELS, CHANNELS } from '../shared/channels.js'
import { applySettingsPatch, makeChannel, makeLiked, makeLogEntry, makeVideo, mergeVaultData, normalizeVaultData, previewOf, replaceWithBackup } from './model.js'
import { buildExampleData } from './example.js'
import { BACKUP_PATTERN, listBackups, openBackup, testFolderWritable } from './backup.js'
import { addToPlaylist, oauthConnect, refreshAccessToken, setThumbnail, uploadVideo } from './youtube.js'

const ALLOWED = new Set(ALLOWED_INVOKE_CHANNELS)
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png'])
const MAX_IMAGE_BYTES = 25 * 1024 * 1024
const PREVIEW_TTL_MS = 10 * 60 * 1000

function errorText(error, fallback = 'Something went wrong.') {
  return error instanceof Error && error.message ? error.message : fallback
}

export function registerIpc({ vaultStore, setAlwaysOnTop, getAlwaysOnTop, getWindowSize, sendToRenderer }) {
  function handle(channel, handler) {
    if (!ALLOWED.has(channel)) {
      throw new Error(`IPC channel is not allowed: ${channel}`)
    }
    ipcMain.handle(channel, (event, ...args) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win) throw new Error('IPC call from an unknown window.')
      return handler(win, ...args)
    })
  }

  function requireUnlocked() {
    if (!vaultStore.isUnlocked()) throw new Error('The vault is locked.')
    return vaultStore.getData()
  }

  // ------------------------------------------------------------ previews

  // Decrypted backup payloads wait here until the user picks Replace or Merge.
  const pendingPreviews = new Map()

  function putPreview(createdAt, payload) {
    for (const [key, entry] of pendingPreviews) {
      if (entry.expiresAt < Date.now()) pendingPreviews.delete(key)
    }
    const token = randomUUID()
    pendingPreviews.set(token, { data: payload, expiresAt: Date.now() + PREVIEW_TTL_MS })
    return { token, preview: previewOf(payload, createdAt) }
  }

  function takePreview(token) {
    const entry = pendingPreviews.get(token)
    pendingPreviews.delete(token)
    if (!entry || entry.expiresAt < Date.now()) throw new Error('The backup preview expired. Open the backup again.')
    return entry.data
  }

  // -------------------------------------------------------------- account

  handle(CHANNELS.AUTH_STATUS, () => vaultStore.status())
  handle(CHANNELS.AUTH_CREATE, (_win, input) => vaultStore.createAccount(input))
  handle(CHANNELS.AUTH_UNLOCK, (_win, input) => vaultStore.unlock(input?.password))
  handle(CHANNELS.AUTH_LOCK, () => {
    vaultStore.lock()
    return vaultStore.status()
  })
  handle(CHANNELS.AUTH_CHANGE_PASSWORD, (_win, input) =>
    vaultStore.changePassword(input?.currentPassword, input?.newPassword)
  )
  handle(CHANNELS.AUTH_RESET, (_win, input) => vaultStore.resetAppData(input?.password))
  handle(CHANNELS.AUTH_ACTIVITY, () => {
    if (vaultStore.isUnlocked()) vaultStore.touch()
    return true
  })

  // ----------------------------------------------------------------- data

  handle(CHANNELS.DATA_GET, () => {
    requireUnlocked()
    return vaultStore.getSanitized()
  })

  handle(CHANNELS.DATA_MUTATE, (_win, action, payload = {}) => {
    const data = requireUnlocked()
    const now = new Date().toISOString()

    switch (action) {
      case 'channel:create': {
        return vaultStore.mutate((current) => {
          current.channels.push(makeChannel({ name: payload.name }, now, current.channels.length))
        })
      }
      case 'channel:update': {
        const channel = data.channels.find((item) => item.id === payload.id)
        if (!channel) throw new Error('Channel not found.')
        return vaultStore.mutate((current) => {
          const target = current.channels.find((item) => item.id === payload.id)
          if (!target) return
          const patch = payload.patch && typeof payload.patch === 'object' ? payload.patch : {}
          const next = makeChannel({ ...target, ...patch, id: target.id, youtube: target.youtube, createdAt: target.createdAt }, now)
          next.updatedAt = now
          Object.assign(target, next)
          for (const video of current.videos) {
            if (video.channelId === target.id && patch.language && patch.updateVideos) {
              video.details.language = next.language
            }
          }
        })
      }
      case 'channel:delete': {
        if (!data.channels.some((item) => item.id === payload.id)) throw new Error('Channel not found.')
        return vaultStore.mutate((current) => {
          current.channels = current.channels.filter((item) => item.id !== payload.id)
          current.videos = current.videos.filter((item) => item.channelId !== payload.id)
        })
      }
      case 'video:create': {
        const channel = data.channels.find((item) => item.id === payload.channelId)
        if (!channel) throw new Error('Channel not found.')
        const created = makeVideo(
          channel.id,
          { title: typeof payload.title === 'string' && payload.title.trim() ? payload.title : 'Untitled' },
          now,
          channel
        )
        return vaultStore.mutate((current) => {
          current.videos.push(created)
        })
      }
      case 'video:update': {
        const video = data.videos.find((item) => item.id === payload.id)
        if (!video) throw new Error('Video not found.')
        return vaultStore.mutate((current) => {
          const index = current.videos.findIndex((item) => item.id === payload.id)
          if (index === -1) return
          const existing = current.videos[index]
          const channel = current.channels.find((item) => item.id === existing.channelId) ?? null
          const patch = payload.patch && typeof payload.patch === 'object' ? payload.patch : {}
          const merged = {
            ...existing,
            ...patch,
            id: existing.id,
            channelId: existing.channelId,
            createdAt: existing.createdAt,
            updatedAt: now,
            details: patch.details ? { ...existing.details, ...patch.details } : existing.details,
            publishResult: patch.publishResult
              ? { ...existing.publishResult, ...patch.publishResult }
              : existing.publishResult,
            aiDrafts: Array.isArray(patch.aiDrafts) ? patch.aiDrafts : existing.aiDrafts
          }
          current.videos[index] = makeVideo(existing.channelId, merged, now, channel)
        })
      }
      case 'video:delete': {
        if (!data.videos.some((item) => item.id === payload.id)) throw new Error('Video not found.')
        return vaultStore.mutate((current) => {
          current.videos = current.videos.filter((item) => item.id !== payload.id)
        })
      }
      case 'liked:add': {
        const item = makeLiked(
          { title: payload.title, text: payload.text, channelId: payload.channelId },
          now
        )
        return vaultStore.mutate((current) => {
          current.likedScripts.unshift(item)
        })
      }
      case 'liked:delete': {
        return vaultStore.mutate((current) => {
          current.likedScripts = current.likedScripts.filter((item) => item.id !== payload.id)
        })
      }
      case 'settings:update': {
        return vaultStore.mutate((current) => {
          applySettingsPatch(current, payload.patch, now)
        })
      }
      default:
        throw new Error('Unknown action.')
    }
  })

  // ------------------------------------------------------------- settings

  handle(CHANNELS.SETTINGS_GET, () => vaultStore.getPrompterSettings())
  handle(CHANNELS.SETTINGS_SET, (_win, patch) => vaultStore.savePrompterSettings(patch))

  // ---------------------------------------------------------------- files

  async function imageData(url) {
    const info = await stat(url)
    if (!info.isFile()) throw new Error('The image file was not found.')
    if (info.size > MAX_IMAGE_BYTES) throw new Error('The image is too large (max 25 MB).')
    const extension = extname(url).toLowerCase()
    if (!IMAGE_EXTENSIONS.has(extension)) throw new Error('Use a JPG or PNG image.')
    const bytes = await readFile(url)
    const mime = extension === '.png' ? 'image/png' : 'image/jpeg'
    return { path: url, name: url.split(/[\\/]/).pop(), size: info.size, dataUrl: `data:${mime};base64,${bytes.toString('base64')}` }
  }

  handle(CHANNELS.FILES_PICK_IMAGE, async (win) => {
    const result = await dialog.showOpenDialog(win, {
      title: 'Choose a thumbnail',
      properties: ['openFile'],
      filters: [{ name: 'Images (JPG, PNG)', extensions: ['jpg', 'jpeg', 'png'] }]
    })
    if (result.canceled || !result.filePaths[0]) return null
    return imageData(result.filePaths[0])
  })

  handle(CHANNELS.FILES_READ_IMAGE, async (_win, path) => {
    if (typeof path !== 'string' || !path) return null
    try {
      return await imageData(path)
    } catch {
      return null
    }
  })

  handle(CHANNELS.FILES_PICK_VIDEO, async (win) => {
    const result = await dialog.showOpenDialog(win, {
      title: 'Choose the recorded video',
      properties: ['openFile'],
      filters: [
        {
          name: 'Video files',
          extensions: ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi', 'wmv', 'flv', 'mpg', 'mpeg', '3gp']
        }
      ]
    })
    if (result.canceled || !result.filePaths[0]) return null
    const path = result.filePaths[0]
    const info = await stat(path)
    return { path, name: path.split(/[\\/]/).pop(), size: info.size }
  })

  handle(CHANNELS.FILES_PICK_FOLDER, async (win) => {
    const result = await dialog.showOpenDialog(win, {
      title: 'Choose the backup folder',
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled || !result.filePaths[0]) return null
    return result.filePaths[0]
  })

  handle(CHANNELS.FILES_PICK_BACKUP, async (win) => {
    const result = await dialog.showOpenDialog(win, {
      title: 'Choose a backup file',
      properties: ['openFile'],
      filters: [{ name: 'Teleprompter backup', extensions: ['tpbackup'] }]
    })
    if (result.canceled || !result.filePaths[0]) return null
    return result.filePaths[0]
  })

  handle(CHANNELS.FILES_CHECK, async (_win, path) => {
    if (typeof path !== 'string' || !path) return { exists: false, size: 0 }
    try {
      const info = await stat(path)
      return { exists: info.isFile(), size: info.size }
    } catch {
      return { exists: false, size: 0 }
    }
  })

  // -------------------------------------------------------------- YouTube

  handle(CHANNELS.YT_CONNECT, async (_win, channelId) => {
    const data = requireUnlocked()
    const channel = data.channels.find((item) => item.id === channelId)
    if (!channel) throw new Error('Channel not found.')
    const { clientId, clientSecret } = data.settings.youtube
    try {
      const result = await oauthConnect({
        clientId,
        clientSecret,
        openExternal: (url) => shell.openExternal(url)
      })
      return vaultStore.mutate((current) => {
        const target = current.channels.find((item) => item.id === channelId)
        if (!target) return
        target.youtube = {
          connected: true,
          channelTitle: result.channelTitle,
          channelId: result.channelId,
          refreshToken: result.refreshToken,
          accessToken: result.accessToken,
          accessTokenExpiresAt: result.expiresAt
        }
        target.updatedAt = new Date().toISOString()
      })
    } catch (error) {
      throw new Error(errorText(error, 'YouTube connect failed.'))
    }
  })

  handle(CHANNELS.YT_DISCONNECT, (_win, channelId) => {
    requireUnlocked()
    return vaultStore.mutate((current) => {
      const target = current.channels.find((item) => item.id === channelId)
      if (!target) return
      target.youtube = {
        connected: false,
        channelTitle: '',
        channelId: '',
        refreshToken: '',
        accessToken: '',
        accessTokenExpiresAt: 0
      }
      target.updatedAt = new Date().toISOString()
    })
  })

  function logUpload(data, channel, video, result, message) {
    data.publishLog.unshift(
      makeLogEntry({
        time: new Date().toISOString(),
        channelId: channel?.id ?? '',
        channelName: channel?.name ?? '',
        videoId: video.id,
        videoTitle: video.title,
        result,
        message
      })
    )
    data.publishLog = data.publishLog.slice(0, 500)
  }

  async function runUpload({ videoId, publishAt }) {
    const data = vaultStore.getData()
    const video = data.videos.find((item) => item.id === videoId)
    const channel = video ? data.channels.find((item) => item.id === video.channelId) : null
    if (!video || !channel) throw new Error('Video not found.')
    const settings = data.settings
    const progress = (percent) => sendToRenderer(CHANNELS.YT_PROGRESS, { videoId, percent })
    let youtubeVideoId = ''

    try {
      const token = await refreshAccessToken({
        clientId: settings.youtube.clientId,
        clientSecret: settings.youtube.clientSecret,
        refreshToken: channel.youtube.refreshToken
      })
      channel.youtube.accessToken = token.accessToken
      channel.youtube.accessTokenExpiresAt = token.expiresAt

      progress(0)
      youtubeVideoId = await uploadVideo({
        accessToken: token.accessToken,
        video,
        filePath: video.videoFilePath,
        onProgress: (percent) => progress(Math.min(99, percent))
      })

      let warning = ''
      if (video.thumbnailPath) {
        try {
          await setThumbnail({
            accessToken: token.accessToken,
            youtubeVideoId,
            thumbnailPath: video.thumbnailPath
          })
        } catch (error) {
          warning = ` Thumbnail not set: ${errorText(error)}`
        }
      }
      if (video.details.playlistId) {
        try {
          await addToPlaylist({
            accessToken: token.accessToken,
            playlistId: video.details.playlistId,
            youtubeVideoId
          })
        } catch (error) {
          warning += ` Playlist not added: ${errorText(error)}`
        }
      }

      const url = `https://www.youtube.com/watch?v=${youtubeVideoId}`
      const finishedAt = new Date().toISOString()
      const sanitized = vaultStore.mutate((current) => {
        const target = current.videos.find((item) => item.id === videoId)
        if (!target) return
        target.publishResult = {
          youtubeVideoId,
          url,
          publishedAt: finishedAt,
          error: ''
        }
        target.status = target.details.publishAt ? 'Scheduled' : 'Published'
        target.updatedAt = finishedAt
        logUpload(
          current,
          current.channels.find((item) => item.id === target.channelId),
          target,
          'success',
          `${target.details.publishAt ? 'Scheduled' : 'Uploaded'}: ${url}${warning}`
        )
      })
      progress(100)
      return { data: sanitized, videoId, url, warning }
    } catch (error) {
      const message = errorText(error, 'Upload failed.')
      const failedAt = new Date().toISOString()
      vaultStore.mutate((current) => {
        const target = current.videos.find((item) => item.id === videoId)
        if (!target) return
        target.publishResult = {
          ...target.publishResult,
          youtubeVideoId: youtubeVideoId || target.publishResult.youtubeVideoId,
          url: youtubeVideoId ? `https://www.youtube.com/watch?v=${youtubeVideoId}` : target.publishResult.url,
          error: message
        }
        target.status = 'Failed'
        target.updatedAt = failedAt
        logUpload(
          current,
          current.channels.find((item) => item.id === target.channelId),
          target,
          'error',
          message
        )
      })
      throw new Error(message)
    }
  }

  // One upload at a time, in the order the user asked for them.
  let uploadQueue = Promise.resolve()

  handle(CHANNELS.YT_UPLOAD, async (_win, payload = {}) => {
    const data = requireUnlocked()
    const video = data.videos.find((item) => item.id === payload.videoId)
    if (!video) throw new Error('Video not found.')
    const channel = data.channels.find((item) => item.id === video.channelId)
    if (!channel) throw new Error('Channel not found.')

    if (video.publishResult.youtubeVideoId && payload.confirmed !== true) {
      return {
        needsConfirm: true,
        youtubeVideoId: video.publishResult.youtubeVideoId,
        url: video.publishResult.url
      }
    }
    if (!channel.youtube.connected) {
      throw new Error('Connect this channel to YouTube first.')
    }
    if (!data.settings.youtube.clientId || !data.settings.youtube.clientSecret) {
      throw new Error('Add your Google OAuth Client ID and Client Secret in Settings first.')
    }

    const details = video.details
    const title = (details.title || video.title || '').trim()
    if (!title) throw new Error('Add a title before uploading.')
    if (title.length > 100) throw new Error('The title must be 100 characters or less.')
    if (details.description.length > 5000) throw new Error('The description must be 5000 characters or less.')
    const tagChars = details.tags.join(',').length
    if (tagChars > 500) throw new Error('The tags must be 500 characters or less in total.')
    if (!video.videoFilePath) throw new Error('Choose the recorded video file first.')
    const check = await stat(video.videoFilePath).catch(() => null)
    if (!check || !check.isFile()) throw new Error('The video file was not found. Choose it again.')

    let publishAt = null
    if (payload.publishAt) {
      const when = new Date(payload.publishAt)
      if (Number.isNaN(when.getTime())) throw new Error('Enter a valid schedule date and time.')
      if (when.getTime() <= Date.now()) throw new Error('The schedule time must be in the future.')
      publishAt = when.toISOString()
    }

    const job = uploadQueue.then(() =>
      runUpload({ videoId: video.id, publishAt })
    )
    uploadQueue = job.then(
      () => undefined,
      () => undefined
    )
    return job
  })

  // --------------------------------------------------------------- backup

  function backupFolder() {
    const data = requireUnlocked()
    return data.settings.backup.folder
  }

  handle(CHANNELS.BACKUP_CHOOSE_FOLDER, async (win) => {
    requireUnlocked()
    const result = await dialog.showOpenDialog(win, {
      title: 'Choose the backup folder',
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled || !result.filePaths[0]) return null
    const folder = result.filePaths[0]
    const test = testFolderWritable(folder)
    const data = vaultStore.mutate((current) => {
      current.settings.backup.folder = folder
    })
    return { folder, test, data }
  })

  handle(CHANNELS.BACKUP_TEST_FOLDER, () => testFolderWritable(backupFolder()))

  handle(CHANNELS.BACKUP_SET_PASSPHRASE, (_win, passphrase) => {
    requireUnlocked()
    vaultStore.setBackupPassphrase(passphrase)
    return { ok: true }
  })

  handle(CHANNELS.BACKUP_NOW, async (_win, passphrase) => {
    requireUnlocked()
    if (typeof passphrase !== 'string' || passphrase.length < 8) {
      throw new Error('The backup passphrase must be at least 8 characters.')
    }
    try {
      const result = await vaultStore.backupNow(passphrase)
      return { name: result.name, path: result.path, createdAt: result.createdAt, data: result.data }
    } catch (error) {
      throw new Error(errorText(error, 'Backup failed.'))
    }
  })

  handle(CHANNELS.BACKUP_LIST, () => {
    requireUnlocked()
    return { folder: backupFolder(), backups: listBackups(backupFolder()) }
  })

  async function previewFile(path, passphrase) {
    if (typeof path !== 'string' || !path) throw new Error('Choose a backup file first.')
    if (typeof passphrase !== 'string' || passphrase.length === 0) {
      throw new Error('Enter the backup passphrase.')
    }
    let text
    try {
      text = readFileSync(path, 'utf8')
    } catch {
      throw new Error('The backup file could not be read.')
    }
    const opened = await openBackup(text, passphrase)
    return putPreview(opened.createdAt, opened.data)
  }

  handle(CHANNELS.BACKUP_PREVIEW, async (_win, payload = {}) => {
    const folder = backupFolder()
    const name = typeof payload.name === 'string' ? payload.name : ''
    if (!BACKUP_PATTERN.test(name)) throw new Error('Choose a valid backup file.')
    const full = resolve(join(folder, name))
    if (!full.startsWith(resolve(folder) + sep)) throw new Error('Choose a valid backup file.')
    return previewFile(full, payload.passphrase)
  })

  handle(CHANNELS.BACKUP_PREVIEW_FILE, (_win, payload = {}) =>
    previewFile(payload.path, payload.passphrase)
  )

  handle(CHANNELS.BACKUP_APPLY, (_win, payload = {}) => {
    const current = requireUnlocked()
    const mode = payload.mode === 'merge' ? 'merge' : 'replace'
    const remote = takePreview(payload.token)
    const now = new Date().toISOString()
    const next =
      mode === 'merge'
        ? mergeVaultData(current, remote, now)
        : replaceWithBackup(remote, now)
    return vaultStore.setSanitized(next)
  })

  handle(CHANNELS.BACKUP_SYNC_CHECK, () => {
    const data = requireUnlocked()
    const newest = vaultStore.newestBackup()
    if (!newest) throw new Error('No backup was found in the backup folder.')
    return {
      backup: { name: newest.name, size: newest.size, createdAt: newest.createdAt },
      lastChange: data.lastDataChangeAt,
      newer: newest.createdAt > data.lastDataChangeAt
    }
  })

  handle(CHANNELS.BACKUP_RESTORE_LOGIN, async (_win, payload = {}) => {
    const remote = takePreview(payload.token)
    return vaultStore.restoreAccountFromBackup({
      data: remote,
      name: payload.name,
      email: payload.email,
      password: payload.password
    })
  })

  // --------------------------------------------------- data import / export

  const pendingDataPreviews = new Map()

  function putDataPreview(payload) {
    for (const [key, entry] of pendingDataPreviews) {
      if (entry.expiresAt < Date.now()) pendingDataPreviews.delete(key)
    }
    const token = randomUUID()
    pendingDataPreviews.set(token, { data: payload, expiresAt: Date.now() + PREVIEW_TTL_MS })
    return { token, preview: previewOf(payload) }
  }

  function takeDataPreview(token) {
    const entry = pendingDataPreviews.get(token)
    pendingDataPreviews.delete(token)
    if (!entry || entry.expiresAt < Date.now()) throw new Error('The data preview expired. Open the file again.')
    return entry.data
  }

  handle(CHANNELS.DATA_EXPORT, async (win) => {
    requireUnlocked()
    const data = vaultStore.getSanitized()
    const result = await dialog.showSaveDialog(win, {
      title: 'Export data',
      defaultPath: 'teleprompter-data.json',
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (result.canceled || !result.filePath) return { saved: false }
    writeFileSync(result.filePath, JSON.stringify(data, null, 2), 'utf8')
    return { saved: true, path: result.filePath }
  })

  handle(CHANNELS.DATA_EXAMPLE, async (win) => {
    const example = buildExampleData()
    const result = await dialog.showSaveDialog(win, {
      title: 'Save example data file',
      defaultPath: 'teleprompter-data-example.json',
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (result.canceled || !result.filePath) return { saved: false }
    writeFileSync(result.filePath, JSON.stringify(example, null, 2), 'utf8')
    return { saved: true, path: result.filePath }
  })

  handle(CHANNELS.DATA_IMPORT, async (win) => {
    requireUnlocked()
    const result = await dialog.showOpenDialog(win, {
      title: 'Choose a data file',
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (result.canceled || !result.filePaths[0]) return null
    const path = result.filePaths[0]
    let text
    try {
      text = readFileSync(path, 'utf8')
    } catch {
      throw new Error('The data file could not be read.')
    }
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {
      throw new Error('This is not a valid JSON file.')
    }
    const normalized = normalizeVaultData(parsed)
    return putDataPreview(normalized)
  })

  handle(CHANNELS.DATA_IMPORT_APPLY, (_win, payload = {}) => {
    const current = requireUnlocked()
    const mode = payload.mode === 'merge' ? 'merge' : 'replace'
    const remote = takeDataPreview(payload.token)
    const now = new Date().toISOString()
    const next =
      mode === 'merge'
        ? mergeVaultData(current, remote, now)
        : replaceWithBackup(remote, now)
    return vaultStore.setSanitized(next)
  })

  // ------------------------------------------------------- window controls

  handle(CHANNELS.WINDOW_MINIMIZE, (win) => {
    win.minimize()
  })
  handle(CHANNELS.WINDOW_TOGGLE_MAXIMIZE, (win) => {
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
    return win.isMaximized()
  })
  handle(CHANNELS.WINDOW_CLOSE, (win) => {
    win.close()
  })
  handle(CHANNELS.WINDOW_IS_MAXIMIZED, (win) => win.isMaximized())

  // Dragging the window from the prompter stage. The renderer sends screen-space
  // deltas; the remainder keeps small sub-pixel moves so the drag stays smooth.
  // Moving with setBounds and an explicit intended size keeps the size fixed.
  let dragRemainder = { x: 0, y: 0 }
  let dragSize = null

  function intendedSize(win) {
    if (typeof getWindowSize === 'function') return getWindowSize()
    const [width, height] = win.getContentSize()
    return { width: Math.max(1, width), height: Math.max(1, height) }
  }

  handle(CHANNELS.WINDOW_DRAG_START, (win) => {
    dragRemainder = { x: 0, y: 0 }
    dragSize = intendedSize(win)
    if (win.isMaximized()) {
      const cursor = screen.getCursorScreenPoint()
      const normal = win.getNormalBounds()
      win.unmaximize()
      win.setBounds({
        x: Math.round(cursor.x - normal.width / 2),
        y: Math.max(0, Math.round(cursor.y - 16)),
        width: dragSize.width,
        height: dragSize.height
      })
    }
  })
  handle(CHANNELS.WINDOW_MOVE_BY, (win, dx, dy) => {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return
    if (!dragSize) dragSize = intendedSize(win)
    dragRemainder.x += dx
    dragRemainder.y += dy
    const stepX = Math.trunc(dragRemainder.x)
    const stepY = Math.trunc(dragRemainder.y)
    if (stepX === 0 && stepY === 0) return
    dragRemainder.x -= stepX
    dragRemainder.y -= stepY
    const [x, y] = win.getPosition()
    win.setBounds({ x: x + stepX, y: y + stepY, width: dragSize.width, height: dragSize.height })
  })

  // Always on top
  handle(CHANNELS.ALWAYS_ON_TOP_SET, (_win, enabled) => setAlwaysOnTop(enabled === true))
  handle(CHANNELS.ALWAYS_ON_TOP_GET, () => getAlwaysOnTop())
}
