// Renderer entry: auth, navigation, channels, videos, liked scripts, publish
// log, settings, prompter and focus mode.
import { normalizeSettings } from '../../shared/settings.js'
import { createAuth } from './auth.js'
import { createConfirm } from './confirm.js'
import { CATEGORIES, CHANNEL_COLORS, LANGUAGES, PRIVACY } from './constants.js'
import { createEditor } from './editor.js'
import { createFocusChrome } from './focusChrome.js'
import { createPrompter } from './prompter.js'
import { createSettings } from './settings.js'
import { createShortcutTooltip } from './shortcutTooltip.js'
import { createTitlebar } from './titlebar.js'
import {
  byId,
  createFormDialog,
  createRestoreDialog,
  createToast,
  el,
  errorMessage,
  formatDateTime,
  formatSize,
  formatUpdated
} from './ui.js'

const state = {
  data: null,
  view: 'dashboard',
  channelId: null,
  videoId: null,
  focus: false,
  settings: null
}

let editor = null
let prompter = null
let focusChrome = null
let shortcutTooltip = null
let confirm = null
let form = null
let restoreChoose = null
let toast = () => {}
let auth = null
let settingsPage = null
let focusSnapshot = null
let prompterStartToken = 0
let lastActivityPing = 0

// ------------------------------------------------------------------ views

const views = {
  dashboard: byId('dashboard-view'),
  video: byId('video-view'),
  liked: byId('liked-view'),
  log: byId('log-view'),
  settings: byId('settings-view'),
  prompter: byId('prompter-view')
}

const els = {
  workspace: byId('workspace'),
  channelList: byId('channel-list'),
  channelListEmpty: byId('channel-list-empty'),
  navLiked: byId('nav-liked'),
  navLog: byId('nav-log'),
  navSettings: byId('nav-settings'),
  navUser: byId('nav-user'),
  signOut: byId('btn-sign-out'),
  addChannel: byId('btn-add-channel'),
  likedSearch: byId('liked-search'),
  likedList: byId('liked-list'),
  likedEmpty: byId('liked-empty'),
  logList: byId('log-list'),
  logEmpty: byId('log-empty'),
  stage: byId('stage'),
  prompterText: byId('prompter-text'),
  padTop: byId('stage-pad-top'),
  padBottom: byId('stage-pad-bottom'),
  playButton: byId('prompter-play'),
  resetButton: byId('prompter-reset'),
  backButton: byId('prompter-back'),
  focusButton: byId('prompter-focus'),
  toolbar: byId('prompter-toolbar'),
  speedValue: byId('speed-value'),
  fontValue: byId('font-value'),
  widthValue: byId('width-value'),
  focusHint: byId('focus-hint'),
  minimizeButton: byId('btn-minimize'),
  maximizeButton: byId('btn-maximize'),
  closeButton: byId('btn-close'),
  alwaysOnTopInput: byId('aot-toggle'),
  confirmDialog: byId('confirm-dialog'),
  confirmTitle: byId('confirm-title'),
  confirmMessage: byId('confirm-message'),
  confirmDelete: byId('confirm-delete'),
  confirmCancel: byId('confirm-cancel'),
  formDialog: byId('form-dialog'),
  formBox: byId('form-box'),
  formTitle: byId('form-title'),
  formMessage: byId('form-message'),
  formFields: byId('form-fields'),
  formError: byId('form-error'),
  formOk: byId('form-ok'),
  formCancel: byId('form-cancel'),
  restoreDialog: byId('restore-dialog'),
  restoreText: byId('restore-dialog-text'),
  restoreReplace: byId('restore-dialog-replace'),
  restoreMerge: byId('restore-dialog-merge'),
  restoreCancel: byId('restore-dialog-cancel'),
  shortcutTooltip: byId('shortcut-tooltip')
}

// ------------------------------------------------------------ data helpers

function getChannel(id) {
  return state.data?.channels.find((channel) => channel.id === id) ?? null
}

function getVideo(id) {
  return state.data?.videos.find((video) => video.id === id) ?? null
}

function channelVideos(channelId) {
  return (state.data?.videos ?? [])
    .filter((video) => video.channelId === channelId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

function ensureSelection() {
  if (!state.data) return
  if (!getChannel(state.channelId)) {
    state.channelId = state.data.channels[0]?.id ?? null
  }
  if (state.videoId && !getVideo(state.videoId)) {
    state.videoId = null
  }
}

function setWorkspaceVisible(visible) {
  els.workspace.hidden = !visible
}

function applyData(data) {
  state.data = data
  ensureSelection()
  els.navUser.textContent = state.authName ? `${state.authName}` : ''
  renderNav()
  if (state.view === 'dashboard') renderDashboard()
  else if (state.view === 'liked') renderLiked()
  else if (state.view === 'log') renderLog()
  else if (state.view === 'settings') settingsPage.render()
  else if (state.view === 'video') editor.setData(data)
}

function render() {
  const view = state.view
  views.dashboard.hidden = view !== 'dashboard'
  views.video.hidden = view !== 'video'
  views.liked.hidden = view !== 'liked'
  views.log.hidden = view !== 'log'
  views.settings.hidden = view !== 'settings'
  views.prompter.hidden = view !== 'prompter'

  els.navLiked.classList.toggle('is-active', view === 'liked')
  els.navLog.classList.toggle('is-active', view === 'log')
  els.navSettings.classList.toggle('is-active', view === 'settings')

  if (view === 'dashboard') renderDashboard()
  else if (view === 'liked') renderLiked()
  else if (view === 'log') renderLog()
  else if (view === 'settings') {
    settingsPage.render()
    void settingsPage.refreshBackups()
  }
}

// -------------------------------------------------------------- navigation

function renderNav() {
  const data = state.data
  els.channelList.replaceChildren()
  const channels = data?.channels ?? []
  els.channelListEmpty.hidden = channels.length > 0
  for (const channel of channels) {
    const item = el('li')
    const button = el('button', 'script-item channel-item')
    button.type = 'button'
    if (channel.id === state.channelId && (state.view === 'dashboard' || state.view === 'video')) {
      button.classList.add('is-selected')
    }
    const dot = el('span', 'channel-dot')
    dot.style.background = channel.color
    const title = el('span', 'script-item__title', channel.name)
    const meta = el('span', 'script-item__time', `${channelVideos(channel.id).length} videos${channel.youtube.connected ? ' · YouTube' : ''}`)
    const wrap = el('span', 'channel-item__text')
    wrap.append(title, meta)
    button.append(dot, wrap)
    button.addEventListener('click', () => void selectChannel(channel.id))
    item.append(button)
    els.channelList.append(item)
  }
}

async function selectChannel(id) {
  if (state.view === 'video') {
    await editor.flush()
    editor.unload()
  }
  state.channelId = id
  state.videoId = null
  state.view = 'dashboard'
  renderNav()
  render()
}

function openVideo(id) {
  const video = getVideo(id)
  if (!video) return
  state.videoId = id
  state.channelId = video.channelId
  editor.load(video, getChannel(video.channelId), state.data)
  state.view = 'video'
  renderNav()
  render()
}

async function newVideo() {
  if (!state.data) return
  if (state.focus) exitFocus()
  let channel = getChannel(state.channelId)
  if (!channel) {
    channel = state.data.channels[0] ?? null
  }
  if (!channel) {
    toast('Add a channel first.')
    return
  }
  if (state.view === 'video') await editor.flush()
  const before = new Set(state.data.videos.map((video) => video.id))
  try {
    const data = await window.api.data.mutate('video:create', { channelId: channel.id })
    const created = data.videos.find((video) => !before.has(video.id))
    applyData(data)
    if (created) openVideo(created.id)
  } catch (error) {
    toast(errorMessage(error))
  }
}

async function deleteVideoFromDashboard(id) {
  const video = getVideo(id)
  if (!video) return
  const ok = await confirm({
    title: 'Delete video?',
    message: `“${video.title}” will be deleted. This cannot be undone.`,
    confirmLabel: 'Delete'
  })
  if (!ok) return
  try {
    const data = await window.api.data.mutate('video:delete', { id })
    if (state.videoId === id) {
      state.videoId = null
      editor.unload()
    }
    applyData(data)
  } catch (error) {
    toast(errorMessage(error))
  }
}

// -------------------------------------------------------------- dashboard

function renderDashboard() {
  const view = views.dashboard
  view.replaceChildren()
  const channel = getChannel(state.channelId)

  if (!channel) {
    const empty = el('div', 'empty')
    empty.append(
      el('p', 'empty__title', 'No channel yet'),
      el('p', 'empty__hint', 'Add a channel to create videos.')
    )
    const button = el('button', 'btn btn--primary', 'Add Channel')
    button.type = 'button'
    button.addEventListener('click', () => void addChannel())
    empty.append(button)
    view.append(empty)
    return
  }

  const head = el('div', 'dash__head')
  const titleWrap = el('div', 'dash__title-wrap')
  const dot = el('span', 'channel-dot channel-dot--big')
  dot.style.background = channel.color
  const title = el('h1', 'page__title', channel.name)
  titleWrap.append(dot, title)
  head.append(titleWrap)

  const actions = el('div', 'row dash__actions')
  const rename = el('button', 'btn', 'Rename')
  rename.type = 'button'
  rename.addEventListener('click', () => void renameChannel(channel))
  const defaults = el('button', 'btn', 'Defaults & AI Style')
  defaults.type = 'button'
  defaults.addEventListener('click', () => void editChannelDefaults(channel))
  const connect = el('button', 'btn', channel.youtube.connected ? '' : 'btn--primary', channel.youtube.connected ? 'Disconnect' : 'Connect Channel')
  connect.type = 'button'
  connect.dataset.action = 'connect'
  connect.addEventListener('click', () => void toggleYoutubeConnection(channel, connect))
  const remove = el('button', 'btn btn--danger', 'Delete')
  remove.type = 'button'
  remove.addEventListener('click', () => void deleteChannel(channel))
  const add = el('button', 'btn btn--primary', 'New Video')
  add.type = 'button'
  add.addEventListener('click', () => void newVideo())
  actions.append(rename, defaults, connect, remove, add)
  head.append(actions)
  view.append(head)

  const yt = el(
    'p',
    channel.youtube.connected ? 'muted small dash__yt' : 'muted small dash__yt',
    channel.youtube.connected
      ? `YouTube connected: ${channel.youtube.channelTitle} (${channel.youtube.channelId})`
      : 'YouTube not connected. Connect a channel to upload videos.'
  )
  view.append(yt)

  const videos = channelVideos(channel.id)
  if (!videos.length) {
    const empty = el('div', 'empty empty--dash')
    empty.append(
      el('p', 'empty__title', 'No videos in this channel'),
      el('p', 'empty__hint', 'Use “New Video” to start.')
    )
    view.append(empty)
    return
  }

  const list = el('div', 'video-cards')
  for (const video of videos) {
    const card = el('div', 'video-card')
    card.dataset.videoId = video.id
    const thumb = el('div', 'video-card__thumb thumb-frame thumb-frame--small')
    const placeholder = el('span', 'muted small', 'No thumbnail')
    thumb.append(placeholder)
    if (video.thumbnailPath) {
      void window.api.files.readImage(video.thumbnailPath).then((info) => {
        if (!info || !card.isConnected) return
        const img = el('img')
        img.alt = ''
        img.src = info.dataUrl
        placeholder.hidden = true
        thumb.append(img)
      })
    }
    const body = el('div', 'video-card__body')
    const titleRow = el('div', 'video-card__title-row')
    titleRow.append(
      el('p', 'video-card__title', video.title),
      el('span', `badge status-${video.status.toLowerCase().replace(/\s+/g, '-')}`, video.status)
    )
    const meta = el('p', 'muted small', `Updated ${formatUpdated(video.updatedAt)}${video.publishResult?.url ? ` · ${video.publishResult.url}` : ''}`)
    const buttons = el('div', 'row')
    const open = el('button', 'btn btn--small btn--primary', 'Open')
    open.type = 'button'
    open.addEventListener('click', () => openVideo(video.id))
    const del = el('button', 'btn btn--small btn--danger', 'Delete')
    del.type = 'button'
    del.addEventListener('click', () => void deleteVideoFromDashboard(video.id))
    buttons.append(open, del)
    body.append(titleRow, meta, buttons)
    card.append(thumb, body)
    list.append(card)
  }
  view.append(list)
}

// ---------------------------------------------------------- channel edits

async function addChannel() {
  const values = await form({
    title: 'Add channel',
    fields: [{ name: 'name', label: 'Channel name', required: true }],
    confirmLabel: 'Add'
  })
  if (!values) return
  const name = values.name.trim()
  if (!name) return
  const before = new Set((state.data?.channels ?? []).map((channel) => channel.id))
  try {
    const data = await window.api.data.mutate('channel:create', { name })
    const created = data.channels.find((channel) => !before.has(channel.id))
    if (created) {
      state.channelId = created.id
      state.videoId = null
      state.view = 'dashboard'
    }
    applyData(data)
    renderNav()
    render()
  } catch (error) {
    toast(errorMessage(error))
  }
}

async function renameChannel(channel) {
  const values = await form({
    title: 'Rename channel',
    fields: [{ name: 'name', label: 'Channel name', value: channel.name, required: true }],
    confirmLabel: 'Save'
  })
  if (!values) return
  const name = values.name.trim()
  if (!name) return
  try {
    applyData(await window.api.data.mutate('channel:update', { id: channel.id, patch: { name } }))
  } catch (error) {
    toast(errorMessage(error))
  }
}

async function editChannelDefaults(channel) {
  const values = await form({
    title: 'Channel defaults',
    message: 'Used as the default for new videos and as hidden instructions for AI scripts.',
    fields: [
      { name: 'name', label: 'Channel name', value: channel.name, required: true },
      {
        name: 'color',
        label: 'Accent color',
        type: 'select',
        value: channel.color,
        options: CHANNEL_COLORS.map((value) => ({ value, label: value }))
      },
      {
        name: 'language',
        label: 'Default language',
        type: 'select',
        value: channel.language,
        options: LANGUAGES.map(([value, label]) => ({ value, label }))
      },
      {
        name: 'categoryId',
        label: 'Default YouTube category',
        type: 'select',
        value: channel.categoryId,
        options: CATEGORIES.map((item) => ({ value: item.id, label: item.name }))
      },
      {
        name: 'privacy',
        label: 'Default privacy',
        type: 'select',
        value: channel.privacy,
        options: PRIVACY.map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) }))
      },
      {
        name: 'aiStylePrompt',
        label: 'AI style prompt',
        type: 'textarea',
        value: channel.aiStylePrompt,
        placeholder: 'Example: short sentences, warm tone, speak to beginners.'
      }
    ],
    confirmLabel: 'Save'
  })
  if (!values) return
  if (!values.name.trim()) return
  try {
    applyData(
      await window.api.data.mutate('channel:update', {
        id: channel.id,
        patch: {
          name: values.name.trim(),
          color: values.color,
          language: values.language,
          categoryId: values.categoryId,
          privacy: values.privacy,
          aiStylePrompt: values.aiStylePrompt
        }
      })
    )
  } catch (error) {
    toast(errorMessage(error))
  }
}

async function deleteChannel(channel) {
  const count = channelVideos(channel.id).length
  const ok = await confirm({
    title: 'Delete channel?',
    message: `“${channel.name}” and its ${count} video${count === 1 ? '' : 's'} will be deleted. This cannot be undone.`,
    confirmLabel: 'Delete'
  })
  if (!ok) return
  if (state.view === 'video') editor.unload()
  try {
    const data = await window.api.data.mutate('channel:delete', { id: channel.id })
    state.videoId = null
    state.channelId = null
    state.view = 'dashboard'
    applyData(data)
    renderNav()
    render()
  } catch (error) {
    toast(errorMessage(error))
  }
}

async function toggleYoutubeConnection(channel, button) {
  if (channel.youtube.connected) {
    const ok = await confirm({
      title: 'Disconnect YouTube?',
      message: `“${channel.name}” will be disconnected from ${channel.youtube.channelTitle || 'YouTube'}. Saved tokens are removed.`,
      confirmLabel: 'Disconnect'
    })
    if (!ok) return
    try {
      applyData(await window.api.youtube.disconnect(channel.id))
      toast('YouTube disconnected.')
    } catch (error) {
      toast(errorMessage(error))
    }
    return
  }
  const previous = button.textContent
  button.disabled = true
  button.textContent = 'Waiting for browser…'
  try {
    const data = await window.api.youtube.connect(channel.id)
    applyData(data)
    const updated = data.channels.find((item) => item.id === channel.id)
    toast(`YouTube connected: ${updated?.youtube.channelTitle ?? ''}`, 5000)
  } catch (error) {
    toast(errorMessage(error, 'YouTube connect failed.'), 7000)
    button.disabled = false
    button.textContent = previous
  }
}

// ------------------------------------------------------------ liked / log

async function useLikedInCurrentVideo(liked) {
  if (!state.videoId || !getVideo(state.videoId)) {
    toast('Open a video first, then use the liked script in it.')
    return
  }
  if (state.view === 'video') await editor.flush()
  try {
    const data = await window.api.data.mutate('video:update', {
      id: state.videoId,
      patch: { readingScript: liked.text }
    })
    state.data = data
    if (state.view === 'video') editor.load(getVideo(state.videoId), getChannel(state.channelId), data)
    renderNav()
    render()
    toast('Reading script updated.')
  } catch (error) {
    toast(errorMessage(error))
  }
}

async function newVideoFromLiked(liked) {
  if (state.view === 'video') await editor.flush()
  let channel = getChannel(liked.channelId) ?? getChannel(state.channelId) ?? state.data.channels[0] ?? null
  if (!channel) {
    toast('Add a channel first.')
    return
  }
  const before = new Set(state.data.videos.map((video) => video.id))
  try {
    let data = await window.api.data.mutate('video:create', {
      channelId: channel.id,
      title: liked.title.slice(0, 200)
    })
    const created = data.videos.find((video) => !before.has(video.id))
    if (!created) return
    data = await window.api.data.mutate('video:update', {
      id: created.id,
      patch: { readingScript: liked.text, status: 'Script ready' }
    })
    state.videoId = created.id
    state.channelId = channel.id
    applyData(data)
    openVideo(created.id)
  } catch (error) {
    toast(errorMessage(error))
  }
}

function renderLiked() {
  const query = els.likedSearch.value.trim().toLowerCase()
  const all = state.data?.likedScripts ?? []
  const items = query
    ? all.filter(
        (item) =>
          item.title.toLowerCase().includes(query) || item.text.toLowerCase().includes(query)
      )
    : all
  els.likedList.replaceChildren()
  els.likedEmpty.hidden = items.length > 0
  if (!items.length) {
    els.likedEmpty.textContent = all.length
      ? 'No liked script matches the search.'
      : 'No liked scripts yet. Use “Favorite” in the AI Draft panel.'
    return
  }
  for (const liked of items) {
    const card = el('div', 'card liked-card')
    const title = el('p', 'card__title', liked.title)
    const meta = el('p', 'muted small', `Saved ${formatUpdated(liked.updatedAt)} · ${liked.text.trim().split(/\s+/).filter(Boolean).length} words`)
    const preview = el('p', 'liked-card__text', liked.text.length > 400 ? `${liked.text.slice(0, 400)}…` : liked.text)
    const actions = el('div', 'row')
    const use = el('button', 'btn btn--small btn--primary', 'Use in current video')
    use.type = 'button'
    use.addEventListener('click', () => void useLikedInCurrentVideo(liked))
    const create = el('button', 'btn btn--small', 'New video from script')
    create.type = 'button'
    create.addEventListener('click', () => void newVideoFromLiked(liked))
    const remove = el('button', 'btn btn--small btn--danger', 'Delete')
    remove.type = 'button'
    remove.addEventListener('click', () => {
      void (async () => {
        const ok = await confirm({
          title: 'Delete liked script?',
          message: `“${liked.title}” will be removed from Liked Scripts.`,
          confirmLabel: 'Delete'
        })
        if (!ok) return
        try {
          applyData(await window.api.data.mutate('liked:delete', { id: liked.id }))
        } catch (error) {
          toast(errorMessage(error))
        }
      })()
    })
    actions.append(use, create, remove)
    card.append(title, meta, preview, actions)
    els.likedList.append(card)
  }
}

function renderLog() {
  const entries = state.data?.publishLog ?? []
  els.logList.replaceChildren()
  els.logEmpty.hidden = entries.length > 0
  for (const entry of [...entries].sort((a, b) => b.time.localeCompare(a.time))) {
    const row = el('div', 'log-row')
    const badge = el('span', `badge ${entry.result === 'success' ? 'badge--ok' : 'badge--error'}`, entry.result === 'success' ? 'OK' : 'Failed')
    const main = el('div', 'log-row__main')
    main.append(
      el('p', 'log-row__title', `${entry.videoTitle || 'Untitled'} · ${entry.channelName || 'Unknown channel'}`),
      el('p', 'muted small', entry.message || '')
    )
    row.append(badge, main, el('span', 'muted small log-row__time', formatDateTime(entry.time)))
    els.logList.append(row)
  }
}

// -------------------------------------------------------------- prompter

async function startPrompter(videoId) {
  const target = videoId ?? state.videoId
  if (!target) return false
  shortcutTooltip?.hide()
  const token = ++prompterStartToken
  if (state.view === 'video') await editor.flush()
  if (token !== prompterStartToken) return false
  const video = getVideo(target)
  if (!video) return false
  state.videoId = target
  state.view = 'prompter'
  render()
  prompter.load(video.readingScript)
  els.stage.focus({ preventScroll: true })
  return true
}

function stopPrompter() {
  shortcutTooltip?.hide()
  prompterStartToken += 1
  prompter.unload()
  state.view = state.videoId && getVideo(state.videoId) ? 'video' : 'dashboard'
  render()
}

function renderControlValues() {
  els.speedValue.textContent = `${state.settings.speed} px/s`
  els.fontValue.textContent = `${state.settings.fontSize} px`
  els.widthValue.textContent = `${state.settings.columnWidth}%`
}

function handlePrompterChange(patch) {
  state.settings = { ...state.settings, ...patch }
  renderControlValues()
  window.api.settings.set(patch).catch(() => {
    // The value still applies for this session if saving fails.
  })
}

function toggleFocus() {
  shortcutTooltip?.hide()
  if (state.focus) exitFocus()
  else enterFocus()
}

function enterFocus() {
  if (state.focus) return
  if (!state.data || !state.videoId || !getVideo(state.videoId)) return

  focusSnapshot = {
    view: state.view,
    scrollTop: prompter.getScrollTop(),
    playing: prompter.isPlaying(),
    stoppedAtBoundary: prompter.isStoppedAtBoundary()
  }

  state.focus = true
  document.body.classList.add('focus-mode')
  focusChrome.showHint()
  focusChrome.startCursorWatch()

  if (focusSnapshot.view !== 'prompter') {
    startPrompter(state.videoId).then((started) => {
      if (started && state.focus && !prompter.isPlaying() && prompter.isAtStart()) {
        prompter.play()
      }
    })
  } else if (!prompter.isPlaying() && prompter.isAtStart()) {
    prompter.play()
  }
}

function exitFocus() {
  if (!state.focus) return
  const snapshot = focusSnapshot
  focusSnapshot = null
  state.focus = false
  document.body.classList.remove('focus-mode')
  focusChrome.stopCursorWatch()
  focusChrome.hideHint()
  if (snapshot && snapshot.view === 'prompter') {
    prompter.restore(snapshot)
  } else {
    stopPrompter()
  }
}

// ------------------------------------------------------- workspace / lock

async function handleUnlocked(result) {
  auth.close()
  state.authName = result.status?.name ?? ''
  state.settings = normalizeSettings(result.data.settings.prompter)
  ensurePrompter()
  state.data = result.data
  state.view = 'dashboard'
  state.videoId = null
  state.channelId = null
  ensureSelection()
  els.likedSearch.value = ''
  setWorkspaceVisible(true)
  renderControlValues()
  renderNav()
  render()
  lastActivityPing = Date.now()
  window.api.auth.activity().catch(() => {})
}

async function handleLocked() {
  if (els.workspace.hidden && byId('auth-view').hidden === false) return
  if (state.focus) {
    focusSnapshot = null
    state.focus = false
    document.body.classList.remove('focus-mode')
    focusChrome.stopCursorWatch()
    focusChrome.hideHint()
  }
  prompter?.unload()
  editor?.unload()
  settingsPage?.onLocked()
  state.data = null
  state.videoId = null
  state.channelId = null
  state.view = 'dashboard'
  setWorkspaceVisible(false)
  try {
    auth.open(await window.api.auth.status())
  } catch {
    // Ignore: the app stays locked.
  }
}

async function signOut() {
  if (els.workspace.hidden) return
  if (state.view === 'video') {
    try {
      await editor.flush()
    } catch {
      // Sign out even if the save fails.
    }
  }
  try {
    await window.api.auth.lock()
  } catch {
    // The lock event still arrives from the main process.
  }
  await handleLocked()
}

// ------------------------------------------------------------- listeners

function bindChrome() {
  els.addChannel.addEventListener('click', () => void addChannel())
  els.navLiked.addEventListener('click', () => {
    state.view = 'liked'
    renderNav()
    render()
  })
  els.navLog.addEventListener('click', () => {
    state.view = 'log'
    renderNav()
    render()
  })
  els.navSettings.addEventListener('click', () => {
    state.view = 'settings'
    renderNav()
    render()
  })
  els.signOut.addEventListener('click', () => void signOut())
  els.likedSearch.addEventListener('input', () => renderLiked())
}

function bindToolbar() {
  els.toolbar.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]')
    if (!button) return
    switch (button.dataset.action) {
      case 'speed-down':
        prompter.nudgeSpeed(-1)
        break
      case 'speed-up':
        prompter.nudgeSpeed(1)
        break
      case 'font-down':
        prompter.nudgeFontSize(-1)
        break
      case 'font-up':
        prompter.nudgeFontSize(1)
        break
      case 'width-down':
        prompter.nudgeColumnWidth(-1)
        break
      case 'width-up':
        prompter.nudgeColumnWidth(1)
        break
    }
  })
  els.playButton.addEventListener('click', () => prompter.togglePlay())
  els.resetButton.addEventListener('click', () => prompter.reset())
  els.backButton.addEventListener('click', () => {
    if (state.focus) exitFocus()
    else stopPrompter()
  })
  els.focusButton.addEventListener('click', () => toggleFocus())
}

function bindKeyboard() {
  window.addEventListener('keydown', (event) => {
    if (els.workspace.hidden) return

    if (event.key === 'F11') {
      event.preventDefault()
      if (!event.repeat) toggleFocus()
      return
    }

    const target = event.target
    const typing =
      target instanceof HTMLElement &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')

    if (event.key === 'Escape') {
      if (state.focus) {
        event.preventDefault()
        exitFocus()
      } else if (state.view === 'prompter') {
        event.preventDefault()
        stopPrompter()
      }
      return
    }

    // Shortcuts that work in every view (Ctrl+N and Ctrl+Shift+D come from the menu).
    const mod = event.ctrlKey || event.metaKey
    if (mod && !event.altKey) {
      const key = event.key.toLowerCase()
      if (key === 't') {
        event.preventDefault()
        if (event.repeat) return
        const next = !els.alwaysOnTopInput.checked
        window.api.alwaysOnTop.set(next).catch(() => {})
      } else if (key === 'm') {
        event.preventDefault()
        if (event.repeat) return
        if (event.shiftKey) void window.api.window.toggleMaximize()
        else void window.api.window.minimize()
      }
      return
    }

    if (typing || state.view !== 'prompter') return
    if (event.altKey || event.metaKey) return

    if (event.code === 'Space') {
      event.preventDefault()
      if (!event.repeat) prompter.togglePlay()
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      prompter.nudgeSpeed(1)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      prompter.nudgeSpeed(-1)
    } else if (event.key === 'r' || event.key === 'R') {
      event.preventDefault()
      if (!event.repeat) prompter.reset()
    } else if (event.key === '-' || event.key === '_') {
      event.preventDefault()
      prompter.nudgeFontSize(-1)
    } else if (event.key === '+' || event.key === '=') {
      event.preventDefault()
      prompter.nudgeFontSize(1)
    } else if (event.key === '[' || event.key === '{') {
      event.preventDefault()
      prompter.nudgeColumnWidth(-1)
    } else if (event.key === ']' || event.key === '}') {
      event.preventDefault()
      prompter.nudgeColumnWidth(1)
    }
  })
}

function bindActivity() {
  const ping = () => {
    if (els.workspace.hidden) return
    const now = Date.now()
    if (now - lastActivityPing < 20000) return
    lastActivityPing = now
    window.api.auth.activity().catch(() => {})
  }
  window.addEventListener('pointerdown', ping, { passive: true })
  window.addEventListener('keydown', ping, { passive: true })
  window.addEventListener('wheel', ping, { passive: true })
  window.addEventListener('focus', () => {
    lastActivityPing = 0
    ping()
  })
}

function handleMenuCommand(command) {
  if (els.workspace.hidden) return
  if (command === 'new-video') {
    void newVideo()
  } else if (command === 'start-prompter') {
    if (!state.focus && state.view !== 'prompter' && state.videoId && getVideo(state.videoId)) {
      void startPrompter(state.videoId)
    }
  } else if (command === 'toggle-focus') {
    toggleFocus()
  } else if (command === 'delete-video' && !state.focus) {
    if (state.view === 'video' && state.videoId) {
      void deleteVideoFromDashboard(state.videoId)
      editor.unload()
      state.videoId = null
      state.view = 'dashboard'
      renderNav()
      render()
    }
  } else if (command === 'sign-out') {
    void signOut()
  }
}

// ------------------------------------------------------------------ init

function ensurePrompter() {
  if (prompter) return
  prompter = createPrompter({
    elements: {
      stage: els.stage,
      text: els.prompterText,
      padTop: els.padTop,
      padBottom: els.padBottom,
      playButton: els.playButton
    },
    initial: state.settings,
    drag: {
      start: () => {
        void window.api.window.dragStart()
      },
      move: (dx, dy) => {
        void window.api.window.moveBy(dx, dy)
      }
    },
    onChange: handlePrompterChange
  })
}

async function init() {
  toast = createToast(byId('toast'))
  confirm = createConfirm({
    elements: {
      root: els.confirmDialog,
      title: els.confirmTitle,
      message: els.confirmMessage,
      confirmButton: els.confirmDelete,
      cancelButton: els.confirmCancel
    }
  })
  form = createFormDialog({
    root: els.formDialog,
    box: els.formBox,
    title: els.formTitle,
    message: els.formMessage,
    fields: [],
    error: els.formError,
    okButton: els.formOk,
    cancelButton: els.formCancel
  })
  restoreChoose = createRestoreDialog({
    root: els.restoreDialog,
    text: els.restoreText,
    replaceButton: els.restoreReplace,
    mergeButton: els.restoreMerge,
    cancelButton: els.restoreCancel
  })

  focusChrome = createFocusChrome({ hint: els.focusHint })
  shortcutTooltip = createShortcutTooltip({ root: els.shortcutTooltip })

  createTitlebar({
    api: window.api,
    elements: {
      minimizeButton: els.minimizeButton,
      maximizeButton: els.maximizeButton,
      closeButton: els.closeButton,
      alwaysOnTopInput: els.alwaysOnTopInput
    },
    onAlwaysOnTopChange: () => {}
  })

  settingsPage = createSettings({
    api: window.api,
    form,
    restoreChoose,
    toast,
    onChange: (data) => {
      const keepVideo = state.view === 'video'
      applyData(data)
      if (keepVideo && state.videoId) {
        // A restore or merge can replace the open video.
        if (!getVideo(state.videoId)) {
          editor.unload()
          state.videoId = null
          state.view = 'dashboard'
          renderNav()
          render()
        }
      }
    },
    getData: () => state.data
  })

  editor = createEditor({
    api: window.api,
    confirm,
    form,
    toast,
    onChange: (data) => applyData(data),
    onBack: () => {
      state.view = 'dashboard'
      state.videoId = null
      editor.unload()
      renderNav()
      render()
    },
    onOpenPrompter: (videoId) => {
      void startPrompter(videoId)
    },
    onDeleted: (data) => {
      state.videoId = null
      state.view = 'dashboard'
      applyData(data)
      renderNav()
      render()
    }
  })

  auth = createAuth({ api: window.api, onUnlocked: (result) => void handleUnlocked(result) })

  bindChrome()
  bindToolbar()
  bindKeyboard()
  bindActivity()
  window.api.menu.onCommand(handleMenuCommand)
  window.api.auth.onLocked(() => void handleLocked())

  const status = await window.api.auth.status()
  if (status.unlocked) {
    const data = await window.api.data.get()
    await handleUnlocked({ status, data })
  } else {
    setWorkspaceVisible(false)
    auth.open(status)
  }
}

init().catch((error) => {
  console.error('Teleprompter failed to start:', error)
})
