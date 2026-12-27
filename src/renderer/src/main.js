// Renderer entry: wires the title bar, script list, editor, prompter and focus mode.
import { normalizeSettings } from '../../shared/settings.js'
import { createConfirm } from './confirm.js'
import { createEditor } from './editor.js'
import { createFocusChrome } from './focusChrome.js'
import { createPrompter } from './prompter.js'
import { createShortcutTooltip } from './shortcutTooltip.js'
import { createTitlebar } from './titlebar.js'

const byId = (id) => document.getElementById(id)

const els = {
  scriptList: byId('script-list'),
  scriptListEmpty: byId('script-list-empty'),
  newScriptButton: byId('btn-new-script'),
  startPrompterButton: byId('btn-start-prompter'),
  deleteScriptButton: byId('btn-delete-script'),
  editorView: byId('editor-view'),
  emptyState: byId('empty-state'),
  titleInput: byId('script-title'),
  bodyInput: byId('script-body'),
  saveStatus: byId('save-status'),
  prompterView: byId('prompter-view'),
  toolbar: byId('prompter-toolbar'),
  stage: byId('stage'),
  prompterText: byId('prompter-text'),
  padTop: byId('stage-pad-top'),
  padBottom: byId('stage-pad-bottom'),
  playButton: byId('prompter-play'),
  resetButton: byId('prompter-reset'),
  backButton: byId('prompter-back'),
  focusButton: byId('prompter-focus'),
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
  shortcutTooltip: byId('shortcut-tooltip')
}

const state = {
  scripts: [],
  selectedId: null,
  view: 'editor',
  focus: false,
  settings: null
}

let editor = null
let prompter = null
let focusChrome = null
let shortcutTooltip = null
let confirm = null
let focusSnapshot = null
let prompterStartToken = 0
let timeFormatter = null

// ----------------------------------------------------------- script data

function getScript(id) {
  return state.scripts.find((script) => script.id === id) ?? null
}

function getSelectedScript() {
  return getScript(state.selectedId)
}

function sortScripts(scripts) {
  return [...scripts].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

function formatUpdated(iso) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  if (!timeFormatter) {
    timeFormatter = new Intl.DateTimeFormat(undefined, {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit'
    })
  }
  return timeFormatter.format(date)
}

function handleScriptSaved(updated) {
  const index = state.scripts.findIndex((script) => script.id === updated.id)
  if (index === -1) return
  state.scripts[index] = updated
  state.scripts = sortScripts(state.scripts)
  renderList()
}

// ----------------------------------------------------------------- views

function setView(view) {
  state.view = view
  const hasScript = Boolean(getSelectedScript())
  els.editorView.hidden = view !== 'editor' || !hasScript
  els.emptyState.hidden = view !== 'editor' || hasScript
  els.prompterView.hidden = view !== 'prompter'
}

function renderList() {
  const fragment = document.createDocumentFragment()
  for (const script of state.scripts) {
    const item = document.createElement('li')
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'script-item'
    button.dataset.scriptId = script.id
    if (script.id === state.selectedId) {
      button.classList.add('is-selected')
      button.setAttribute('aria-current', 'true')
    }

    const title = document.createElement('span')
    title.className = 'script-item__title'
    title.textContent = script.title

    const time = document.createElement('span')
    time.className = 'script-item__time'
    time.textContent = formatUpdated(script.updatedAt)

    button.append(title, time)
    item.append(button)
    fragment.append(item)
  }
  els.scriptList.replaceChildren(fragment)
  els.scriptListEmpty.hidden = state.scripts.length > 0
}

function updateSidebarButtons() {
  const hasSelection = Boolean(getSelectedScript())
  els.startPrompterButton.disabled = !hasSelection
  els.deleteScriptButton.disabled = !hasSelection
}

// --------------------------------------------------------- script actions

async function newScript() {
  if (state.focus) exitFocus()
  await editor.flush()
  if (state.view === 'prompter') stopPrompter()

  const created = await window.api.scripts.create({ title: '', body: '' })
  state.scripts = sortScripts([created, ...state.scripts])
  state.selectedId = created.id
  editor.load(created)
  setView('editor')
  renderList()
  updateSidebarButtons()
  editor.focusTitle()
}

async function selectScript(id) {
  if (!getScript(id)) return
  if (state.view === 'prompter') stopPrompter()
  await editor.flush()

  state.selectedId = id
  editor.load(getScript(id))
  setView('editor')
  renderList()
  updateSidebarButtons()
}

async function deleteSelectedScript() {
  const script = getSelectedScript()
  if (!script) return

  const confirmed = await confirm({
    title: 'Delete script?',
    message: `“${script.title}” will be deleted. This cannot be undone.`,
    confirmLabel: 'Delete'
  })
  if (!confirmed) return

  editor.cancelPendingSave()
  if (state.view === 'prompter') stopPrompter()

  const index = state.scripts.findIndex((item) => item.id === script.id)
  const removed = await window.api.scripts.remove(script.id)
  if (!removed) return

  state.scripts = state.scripts.filter((item) => item.id !== script.id)
  const next = state.scripts[index] ?? state.scripts[index - 1] ?? null
  state.selectedId = next ? next.id : null
  editor.load(next)
  setView('editor')
  renderList()
  updateSidebarButtons()
}

// -------------------------------------------------------------- prompter

async function startPrompter() {
  const selected = getSelectedScript()
  if (!selected) return false

  shortcutTooltip?.hide()
  const token = ++prompterStartToken
  await editor.flush()
  if (token !== prompterStartToken) return false

  const script = getScript(selected.id)
  if (!script) return false

  setView('prompter')
  prompter.load(script.body)
  // Keep keyboard shortcuts away from the hidden editor fields.
  els.stage.focus({ preventScroll: true })
  return true
}

function stopPrompter() {
  shortcutTooltip?.hide()
  prompterStartToken += 1
  prompter.unload()
  setView('editor')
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

// ------------------------------------------------------------ focus mode

function toggleFocus() {
  shortcutTooltip?.hide()
  if (state.focus) exitFocus()
  else enterFocus()
}

function enterFocus() {
  if (state.focus) return
  if (!getSelectedScript()) return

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
    // Coming from the editor: show the selected script in the prompter first.
    startPrompter().then((started) => {
      // Entering focus mode starts auto-scroll when the prompter is paused at the start.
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
    // Back to the prompter with the scroll state it had before focus mode.
    prompter.restore(snapshot)
  } else {
    stopPrompter()
  }
}

// ------------------------------------------------------------- listeners

function bindSidebar() {
  els.newScriptButton.addEventListener('click', () => {
    void newScript()
  })
  els.startPrompterButton.addEventListener('click', () => {
    if (state.focus) return
    void startPrompter()
  })
  els.deleteScriptButton.addEventListener('click', () => {
    void deleteSelectedScript()
  })
  els.scriptList.addEventListener('click', (event) => {
    const item = event.target.closest('button[data-script-id]')
    if (!item) return
    void selectScript(item.dataset.scriptId)
  })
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
    if (event.key === 'F11') {
      event.preventDefault()
      if (!event.repeat) toggleFocus()
      return
    }

    const target = event.target
    const typing =
      target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')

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

    // Shortcuts that work in both views (Ctrl+N and Ctrl+Shift+D come from the menu).
    const mod = event.ctrlKey || event.metaKey
    if (mod && !event.altKey) {
      const key = event.key.toLowerCase()
      if (key === 't') {
        event.preventDefault()
        if (event.repeat) return
        const next = !state.settings.alwaysOnTop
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

function handleMenuCommand(command) {
  if (command === 'new-script') {
    void newScript()
  } else if (command === 'start-prompter') {
    if (!state.focus && state.view === 'editor' && getSelectedScript()) void startPrompter()
  } else if (command === 'toggle-focus') {
    toggleFocus()
  } else if (command === 'delete-script' && !state.focus) {
    void deleteSelectedScript()
  }
}

// ------------------------------------------------------------------ init

async function init() {
  const [rawSettings, scripts] = await Promise.all([
    window.api.settings.get(),
    window.api.scripts.list()
  ])

  state.settings = normalizeSettings(rawSettings)
  state.scripts = sortScripts(Array.isArray(scripts) ? scripts : [])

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

  editor = createEditor({
    api: window.api,
    elements: {
      titleInput: els.titleInput,
      bodyInput: els.bodyInput,
      status: els.saveStatus
    },
    onSaved: handleScriptSaved
  })

  focusChrome = createFocusChrome({ hint: els.focusHint })
  shortcutTooltip = createShortcutTooltip({ root: els.shortcutTooltip })

  confirm = createConfirm({
    elements: {
      root: els.confirmDialog,
      title: els.confirmTitle,
      message: els.confirmMessage,
      confirmButton: els.confirmDelete,
      cancelButton: els.confirmCancel
    }
  })

  createTitlebar({
    api: window.api,
    elements: {
      minimizeButton: els.minimizeButton,
      maximizeButton: els.maximizeButton,
      closeButton: els.closeButton,
      alwaysOnTopInput: els.alwaysOnTopInput
    },
    onAlwaysOnTopChange: (enabled) => {
      state.settings.alwaysOnTop = enabled
    }
  })

  bindSidebar()
  bindToolbar()
  bindKeyboard()
  window.api.menu.onCommand(handleMenuCommand)
  renderControlValues()

  const first = state.scripts[0] ?? null
  state.selectedId = first ? first.id : null
  editor.load(first)
  setView('editor')
  renderList()
  updateSidebarButtons()
}

init().catch((error) => {
  console.error('Teleprompter failed to start:', error)
})
