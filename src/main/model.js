// Data model for the v2 vault: channels, videos, liked scripts, publish log
// and settings. Pure functions, no Electron imports.
import { randomUUID } from 'node:crypto'
import { DEFAULT_SETTINGS, normalizeSettings } from '../shared/settings.js'

export const CATEGORIES = Object.freeze([
  { id: '22', name: 'People & Blogs' },
  { id: '27', name: 'Education' },
  { id: '28', name: 'Science & Technology' },
  { id: '24', name: 'Entertainment' },
  { id: '26', name: 'Howto & Style' },
  { id: '25', name: 'News & Politics' },
  { id: '23', name: 'Comedy' },
  { id: '20', name: 'Gaming' },
  { id: '10', name: 'Music' },
  { id: '19', name: 'Travel & Events' },
  { id: '17', name: 'Sports' },
  { id: '15', name: 'Pets & Animals' },
  { id: '1', name: 'Film & Animation' },
  { id: '2', name: 'Autos & Vehicles' }
])

export const STATUSES = Object.freeze([
  'Idea',
  'Script ready',
  'Recorded',
  'Ready to upload',
  'Scheduled',
  'Published',
  'Failed'
])

export const PRIVACY = Object.freeze(['public', 'unlisted', 'private'])

export const LIMITS = Object.freeze({ title: 100, description: 5000, tags: 500 })

export const CHANNEL_COLORS = Object.freeze([
  '#8ab4ff',
  '#ff8a8a',
  '#8affb0',
  '#ffd28a',
  '#d08aff',
  '#8ae8ff'
])

export const LANGUAGES = Object.freeze([
  ['en', 'English'],
  ['bn', 'Bangla'],
  ['hi', 'Hindi'],
  ['ur', 'Urdu'],
  ['es', 'Spanish'],
  ['ar', 'Arabic'],
  ['fr', 'French'],
  ['de', 'German'],
  ['pt', 'Portuguese'],
  ['id', 'Indonesian']
])

export const PROVIDER_TYPES = Object.freeze(['gemini', 'openai', 'cli'])

export function nowIso() {
  return new Date().toISOString()
}

function text(value, fallback = '') {
  return typeof value === 'string' ? value : fallback
}

function clean(value, fallback = '') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

function toList(value, stripHash = false) {
  let items = []
  if (Array.isArray(value)) items = value
  else if (typeof value === 'string') items = value.split(/[,\n]/)
  const out = []
  for (const item of items) {
    if (typeof item !== 'string') continue
    let entry = item.trim()
    if (stripHash) entry = entry.replace(/^#+/, '').trim()
    if (entry && !out.includes(entry)) out.push(entry)
  }
  return out
}

// ---------------------------------------------------------------- channel

function normalizeYoutube(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  return {
    connected: source.connected === true && Boolean(source.refreshToken),
    channelTitle: text(source.channelTitle),
    channelId: text(source.channelId),
    refreshToken: text(source.refreshToken),
    accessToken: text(source.accessToken),
    accessTokenExpiresAt: Number.isFinite(source.accessTokenExpiresAt)
      ? source.accessTokenExpiresAt
      : 0
  }
}

export function makeChannel(input = {}, now = nowIso(), index = 0) {
  const source = input && typeof input === 'object' ? input : {}
  return {
    id: clean(source.id) || randomUUID(),
    name: clean(source.name, 'New Channel').slice(0, 80),
    color: clean(source.color, CHANNEL_COLORS[index % CHANNEL_COLORS.length]),
    language: clean(source.language, 'en'),
    categoryId: clean(source.categoryId, '22'),
    privacy: PRIVACY.includes(source.privacy) ? source.privacy : 'private',
    aiStylePrompt: text(source.aiStylePrompt),
    youtube: normalizeYoutube(source.youtube),
    createdAt: text(source.createdAt, now),
    updatedAt: text(source.updatedAt, now)
  }
}

// ------------------------------------------------------------------ video

export function makeDetails(input = {}, channel = null) {
  const source = input && typeof input === 'object' ? input : {}
  return {
    title: text(source.title).slice(0, 200),
    description: text(source.description),
    tags: toList(source.tags),
    hashtags: toList(source.hashtags, true),
    categoryId: clean(source.categoryId, channel?.categoryId || '22'),
    privacy: PRIVACY.includes(source.privacy) ? source.privacy : channel?.privacy || 'private',
    publishAt: typeof source.publishAt === 'string' && source.publishAt ? source.publishAt : null,
    madeForKids: source.madeForKids === true,
    language: clean(source.language, channel?.language || 'en'),
    playlistId: clean(source.playlistId)
  }
}

export function makeVideo(channelId, input = {}, now = nowIso(), channel = null) {
  const source = input && typeof input === 'object' ? input : {}
  const result = source.publishResult && typeof source.publishResult === 'object'
    ? source.publishResult
    : {}
  return {
    id: clean(source.id) || randomUUID(),
    channelId: clean(channelId),
    title: clean(source.title, 'Untitled').slice(0, 200),
    notes: text(source.notes),
    readingScript: text(source.readingScript),
    details: makeDetails(source.details, channel),
    thumbnailPath: text(source.thumbnailPath),
    videoFilePath: text(source.videoFilePath),
    status: STATUSES.includes(source.status) ? source.status : 'Idea',
    publishResult: {
      youtubeVideoId: text(result.youtubeVideoId),
      url: text(result.url),
      publishedAt: text(result.publishedAt),
      error: text(result.error)
    },
    aiDrafts: Array.isArray(source.aiDrafts)
      ? source.aiDrafts
          .filter((draft) => draft && typeof draft.text === 'string')
          .map((draft) => ({
            id: clean(draft.id) || randomUUID(),
            text: draft.text,
            providerId: text(draft.providerId),
            idea: text(draft.idea),
            createdAt: text(draft.createdAt, now)
          }))
      : [],
    createdAt: text(source.createdAt, now),
    updatedAt: text(source.updatedAt, now)
  }
}

export function makeLiked(input = {}, now = nowIso()) {
  const source = input && typeof input === 'object' ? input : {}
  return {
    id: clean(source.id) || randomUUID(),
    title: clean(source.title, 'Untitled').slice(0, 200),
    text: text(source.text),
    channelId: text(source.channelId),
    createdAt: text(source.createdAt, now),
    updatedAt: text(source.updatedAt, now)
  }
}

export function makeLogEntry(input = {}, now = nowIso()) {
  return {
    id: clean(input.id) || randomUUID(),
    time: text(input.time, now),
    channelId: text(input.channelId),
    channelName: text(input.channelName),
    videoId: text(input.videoId),
    videoTitle: text(input.videoTitle),
    result: input.result === 'success' ? 'success' : 'error',
    message: text(input.message)
  }
}

// -------------------------------------------------------------- providers

export function makeProvider(input = {}, existing = null, now = nowIso()) {
  const source = input && typeof input === 'object' ? input : {}
  const type = PROVIDER_TYPES.includes(source.type) ? source.type : 'gemini'
  const typedKey = typeof source.apiKey === 'string' ? source.apiKey.trim() : ''
  const defaults =
    type === 'gemini'
      ? { model: 'gemini-2.5-flash', baseUrl: '', command: '' }
      : type === 'openai'
        ? { model: 'gpt-4o-mini', baseUrl: 'https://api.openai.com/v1', command: '' }
        : { model: '', baseUrl: '', command: 'gemini -p {prompt}' }
  return {
    id: clean(source.id) || existing?.id || randomUUID(),
    type,
    name: clean(source.name, type === 'cli' ? 'CLI agent' : type === 'gemini' ? 'Gemini API' : 'OpenAI-compatible').slice(0, 80),
    model: clean(source.model, defaults.model),
    baseUrl: clean(source.baseUrl, defaults.baseUrl),
    command: text(source.command, defaults.command).trim(),
    // An empty key in an edit keeps the saved key. Keys never go back to the renderer.
    apiKey: typedKey || existing?.apiKey || '',
    createdAt: existing?.createdAt || now,
    updatedAt: now
  }
}

// --------------------------------------------------------------- settings

export function defaultSettings() {
  return {
    prompter: { ...DEFAULT_SETTINGS },
    autoLockMinutes: 15,
    aiProviders: [],
    defaultProviderId: null,
    youtube: { clientId: '', clientSecret: '' },
    backup: { folder: '', autoBackup: false, intervalMinutes: 30, lastBackupAt: null }
  }
}

export function normalizeSettingsV2(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const backup = source.backup && typeof source.backup === 'object' ? source.backup : {}
  const youtube = source.youtube && typeof source.youtube === 'object' ? source.youtube : {}
  const providers = Array.isArray(source.aiProviders)
    ? source.aiProviders
        .filter((item) => item && typeof item === 'object')
        .map((item) => makeProvider(item, item))
    : []
  const autoLock = Number(source.autoLockMinutes)
  const interval = Number(backup.intervalMinutes)
  const ids = new Set(providers.map((provider) => provider.id))
  return {
    prompter: normalizeSettings(source.prompter),
    autoLockMinutes:
      Number.isFinite(autoLock) && autoLock >= 0 ? Math.min(600, Math.round(autoLock)) : 15,
    aiProviders: providers,
    defaultProviderId:
      typeof source.defaultProviderId === 'string' && ids.has(source.defaultProviderId)
        ? source.defaultProviderId
        : providers[0]?.id ?? null,
    youtube: {
      clientId: text(youtube.clientId).trim(),
      clientSecret: text(youtube.clientSecret).trim()
    },
    backup: {
      folder: text(backup.folder),
      autoBackup: backup.autoBackup === true,
      intervalMinutes:
        Number.isFinite(interval) && interval >= 1 ? Math.min(1440, Math.round(interval)) : 30,
      lastBackupAt: typeof backup.lastBackupAt === 'string' ? backup.lastBackupAt : null
    }
  }
}

export function defaultVaultData(now = nowIso()) {
  return {
    version: 2,
    channels: [],
    videos: [],
    likedScripts: [],
    publishLog: [],
    settings: defaultSettings(),
    lastDataChangeAt: now
  }
}

export function normalizeVaultData(raw, now = nowIso()) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const channels = Array.isArray(source.channels)
    ? source.channels
        .filter((item) => item && typeof item === 'object')
        .map((item, index) => makeChannel(item, now, index))
    : []
  const byId = new Map(channels.map((channel) => [channel.id, channel]))
  const videos = Array.isArray(source.videos)
    ? source.videos
        .filter((item) => item && typeof item === 'object' && byId.has(item.channelId))
        .map((item) => makeVideo(item.channelId, item, now, byId.get(item.channelId)))
    : []
  return {
    version: 2,
    channels,
    videos,
    likedScripts: Array.isArray(source.likedScripts)
      ? source.likedScripts
          .filter((item) => item && typeof item === 'object')
          .map((item) => makeLiked(item, now))
      : [],
    publishLog: Array.isArray(source.publishLog)
      ? source.publishLog
          .filter((item) => item && typeof item === 'object')
          .map((item) => makeLogEntry(item, now))
      : [],
    settings: normalizeSettingsV2(source.settings),
    lastDataChangeAt: text(source.lastDataChangeAt, now)
  }
}

/** Apply a settings patch from the renderer. Secrets stay when the incoming value is empty. */
export function applySettingsPatch(data, patch, now = nowIso()) {
  const source = patch && typeof patch === 'object' ? patch : {}
  const current = data.settings

  if (source.prompter && typeof source.prompter === 'object') {
    current.prompter = normalizeSettings(source.prompter, current.prompter)
  }
  if (source.autoLockMinutes !== undefined) {
    const value = Number(source.autoLockMinutes)
    if (Number.isFinite(value)) current.autoLockMinutes = Math.min(600, Math.max(0, Math.round(value)))
  }
  if (Array.isArray(source.aiProviders)) {
    const previous = new Map(current.aiProviders.map((provider) => [provider.id, provider]))
    const next = source.aiProviders
      .filter((item) => item && typeof item === 'object')
      .map((item) => makeProvider(item, previous.get(item.id) ?? null, now))
    const ids = new Set(next.map((provider) => provider.id))
    current.aiProviders = next
    if (!ids.has(current.defaultProviderId)) {
      current.defaultProviderId = next[0]?.id ?? null
    }
  }
  if (source.defaultProviderId !== undefined) {
    const ids = new Set(current.aiProviders.map((provider) => provider.id))
    current.defaultProviderId = ids.has(source.defaultProviderId) ? source.defaultProviderId : null
  }
  if (source.youtube && typeof source.youtube === 'object') {
    if (typeof source.youtube.clientId === 'string') {
      current.youtube.clientId = source.youtube.clientId.trim()
    }
    const secret = typeof source.youtube.clientSecret === 'string' ? source.youtube.clientSecret.trim() : ''
    if (secret) current.youtube.clientSecret = secret
  }
  if (source.backup && typeof source.backup === 'object') {
    const backup = source.backup
    if (typeof backup.folder === 'string') current.backup.folder = backup.folder
    if (typeof backup.autoBackup === 'boolean') current.backup.autoBackup = backup.autoBackup
    if (backup.intervalMinutes !== undefined) {
      const value = Number(backup.intervalMinutes)
      if (Number.isFinite(value)) {
        current.backup.intervalMinutes = Math.min(1440, Math.max(1, Math.round(value)))
      }
    }
    if (typeof backup.lastBackupAt === 'string' || backup.lastBackupAt === null) {
      current.backup.lastBackupAt = backup.lastBackupAt
    }
  }
  return current
}

/** Copy of the vault that is safe to send to the renderer. No keys, secrets or tokens. */
export function sanitizeForRenderer(data) {
  return {
    version: 2,
    channels: data.channels.map((channel) => ({
      id: channel.id,
      name: channel.name,
      color: channel.color,
      language: channel.language,
      categoryId: channel.categoryId,
      privacy: channel.privacy,
      aiStylePrompt: channel.aiStylePrompt,
      youtube: {
        connected: channel.youtube.connected === true,
        channelTitle: channel.youtube.channelTitle,
        channelId: channel.youtube.channelId
      },
      createdAt: channel.createdAt,
      updatedAt: channel.updatedAt
    })),
    videos: data.videos.map((video) => ({
      ...video,
      details: { ...video.details, tags: [...video.details.tags], hashtags: [...video.details.hashtags] },
      publishResult: { ...video.publishResult },
      aiDrafts: video.aiDrafts.map((draft) => ({ ...draft }))
    })),
    likedScripts: data.likedScripts.map((item) => ({ ...item })),
    publishLog: data.publishLog.map((item) => ({ ...item })),
    settings: {
      prompter: { ...data.settings.prompter },
      autoLockMinutes: data.settings.autoLockMinutes,
      defaultProviderId: data.settings.defaultProviderId,
      aiProviders: data.settings.aiProviders.map((provider) => ({
        id: provider.id,
        type: provider.type,
        name: provider.name,
        model: provider.model,
        baseUrl: provider.baseUrl,
        command: provider.command,
        hasApiKey: Boolean(provider.apiKey)
      })),
      youtube: {
        clientId: data.settings.youtube.clientId,
        hasClientSecret: Boolean(data.settings.youtube.clientSecret)
      },
      backup: { ...data.settings.backup }
    },
    lastDataChangeAt: data.lastDataChangeAt
  }
}

export function previewOf(data, createdAt = null) {
  const normalized = normalizeVaultData(data)
  return {
    createdAt,
    channels: normalized.channels.map((channel) => channel.name),
    videos: normalized.videos.length,
    likedScripts: normalized.likedScripts.length,
    publishLog: normalized.publishLog.length,
    channelCount: normalized.channels.length
  }
}

// ------------------------------------------------------------------ merge

function newer(remote, local) {
  return String(remote.updatedAt || '') > String(local.updatedAt || '')
}

function mergeList(localList, remoteList) {
  const result = localList.map((item) => ({ ...item }))
  const index = new Map(result.map((item, position) => [item.id, position]))
  for (const remote of remoteList) {
    if (!remote || typeof remote.id !== 'string') continue
    const position = index.get(remote.id)
    if (position === undefined) {
      index.set(remote.id, result.length)
      result.push({ ...remote })
    } else if (newer(remote, result[position])) {
      result[position] = { ...remote }
    }
  }
  return result
}

/**
 * Merge a backup into the local data. Missing records are added; an existing
 * record is replaced only when the backup copy is newer. Deletions are ignored.
 * Running the same merge twice gives the same result.
 */
export function mergeVaultData(local, remote, now = nowIso()) {
  const a = normalizeVaultData(local, now)
  const b = normalizeVaultData(remote, now)
  const channels = mergeList(a.channels, b.channels)
  const channelIds = new Set(channels.map((channel) => channel.id))
  const videos = mergeList(a.videos, b.videos).filter((video) => channelIds.has(video.channelId))
  const likedScripts = mergeList(a.likedScripts, b.likedScripts)
  const logKnown = new Set(a.publishLog.map((entry) => entry.id))
  const publishLog = [
    ...a.publishLog.map((entry) => ({ ...entry })),
    ...b.publishLog.filter((entry) => !logKnown.has(entry.id)).map((entry) => ({ ...entry }))
  ].sort((x, y) => x.time.localeCompare(y.time))
  return normalizeVaultData(
    {
      channels,
      videos,
      likedScripts,
      publishLog,
      settings: a.settings,
      lastDataChangeAt: now
    },
    now
  )
}

/** Replace local data with a backup payload, keeping local settings that the backup lacks. */
export function replaceWithBackup(remote, now = nowIso()) {
  const restored = normalizeVaultData(remote, now)
  restored.lastDataChangeAt = now
  return restored
}
