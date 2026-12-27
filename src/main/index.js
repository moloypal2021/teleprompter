// Main process: window lifecycle, always-on-top state, menu, vault and IPC wiring.
import { app, BrowserWindow } from 'electron'
import { join } from 'node:path'
import { CHANNELS } from '../shared/channels.js'
import {
  MIN_HEIGHT,
  MIN_WIDTH,
  resolveWindowState,
  sizeCorrectionFor,
  toStoredWindowState
} from './windowState.js'
import { setupAlwaysOnTop } from './alwaysOnTop.js'
import { registerIpc } from './ipc.js'
import { buildAppMenu } from './menu.js'
import { createVaultStore } from './vaultStore.js'

const isDev = !app.isPackaged
const AUTO_BACKUP_TICK_MS = 60000

let mainWindow = null
let alwaysOnTop = null
let vaultStore = null
let autoBackupTimer = 0
let quitting = false
// Extra outer size a frameless thickFrame window adds on Windows.
let sizeCorrection = { width: 0, height: 0 }
// The intended outer size of the normal (not maximized) window. Dragging uses
// this value so display-scale rounding cannot change the size.
let windowSize = { width: 0, height: 0 }

function sendToRenderer(channel, payload) {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return
  mainWindow.webContents.send(channel, payload)
}

function setAlwaysOnTop(enabled) {
  const next = alwaysOnTop.set(enabled === true)
  const saved = vaultStore?.getWindowState() ?? {}
  vaultStore?.saveWindowState({ ...saved, alwaysOnTop: next })
  refreshMenu()
  sendToRenderer(CHANNELS.ALWAYS_ON_TOP_CHANGED, next)
  return next
}

function refreshMenu() {
  buildAppMenu({
    alwaysOnTop: alwaysOnTop ? alwaysOnTop.isEnabled() : false,
    onNewVideo: () => sendToRenderer(CHANNELS.MENU_COMMAND, 'new-video'),
    onDeleteVideo: () => sendToRenderer(CHANNELS.MENU_COMMAND, 'delete-video'),
    onStartPrompter: () => sendToRenderer(CHANNELS.MENU_COMMAND, 'start-prompter'),
    onToggleFocus: () => sendToRenderer(CHANNELS.MENU_COMMAND, 'toggle-focus'),
    onToggleAlwaysOnTop: (enabled) => setAlwaysOnTop(enabled),
    onSignOut: () => sendToRenderer(CHANNELS.MENU_COMMAND, 'sign-out')
  })
}

function createWindow() {
  const savedState = vaultStore.getWindowState() ?? {}
  const resolved = resolveWindowState(savedState)

  mainWindow = new BrowserWindow({
    ...resolved.bounds,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    show: false,
    frame: false,
    thickFrame: true,
    backgroundColor: '#000000',
    autoHideMenuBar: true,
    title: 'Teleprompter',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      webSecurity: true,
      // Keep the animation clock running while the window is covered.
      backgroundThrottling: false
    }
  })

  alwaysOnTop = setupAlwaysOnTop(mainWindow, savedState.alwaysOnTop === true)

  // A frameless window with thickFrame reports a slightly larger outer size
  // than it was created with. Apply the saved size once more and remember
  // the remaining difference, so the saved size does not grow on each launch
  // and the drag code can keep the window size fixed.
  if (resolved.positioned) {
    mainWindow.setBounds(resolved.bounds)
  } else {
    const created = mainWindow.getBounds()
    mainWindow.setBounds({
      x: Math.round(created.x + (created.width - resolved.bounds.width) / 2),
      y: Math.round(created.y + (created.height - resolved.bounds.height) / 2),
      width: resolved.bounds.width,
      height: resolved.bounds.height
    })
  }
  sizeCorrection = { width: 0, height: 0 }
  sizeCorrection = sizeCorrectionFor(mainWindow.getBounds(), resolved.bounds)
  windowSize = { width: resolved.bounds.width, height: resolved.bounds.height }

  mainWindow.once('ready-to-show', () => {
    if (resolved.maximized) mainWindow.maximize()
    mainWindow.show()
  })

  const notifyWindowState = () => {
    sendToRenderer(CHANNELS.WINDOW_STATE_CHANGED, { maximized: mainWindow.isMaximized() })
  }
  mainWindow.on('maximize', notifyWindowState)
  mainWindow.on('unmaximize', notifyWindowState)

  // Follow real edge resizing. Small differences (2 px or less) come from
  // rounding during drags and maximize changes, so they are ignored.
  mainWindow.on('resize', () => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMaximized()) return
    const bounds = mainWindow.getNormalBounds()
    const width = Math.max(MIN_WIDTH, bounds.width - sizeCorrection.width)
    const height = Math.max(MIN_HEIGHT, bounds.height - sizeCorrection.height)
    if (Math.abs(width - windowSize.width) > 2) windowSize.width = width
    if (Math.abs(height - windowSize.height) > 2) windowSize.height = height
  })

  mainWindow.on('close', () => {
    const normalBounds = mainWindow.getNormalBounds()
    const state = toStoredWindowState(normalBounds, sizeCorrection, mainWindow.isMaximized())
    state.alwaysOnTop = alwaysOnTop ? alwaysOnTop.isEnabled() : false
    vaultStore.saveWindowState(state)
  })

  // No remote content: block new windows and in-app navigation.
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault())

  const devServerUrl = process.env.ELECTRON_RENDERER_URL
  if (isDev && devServerUrl) {
    mainWindow.loadURL(devServerUrl)
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  mainWindow.on('closed', () => {
    mainWindow = null
    alwaysOnTop = null
  })
}

const hasSingleInstanceLock = app.requestSingleInstanceLock()

if (!hasSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  })

  app.whenReady().then(() => {
    vaultStore = createVaultStore({
      userDataDir: app.getPath('userData'),
      onLocked: () => {
        sendToRenderer(CHANNELS.AUTH_LOCKED, true)
      }
    })
    createWindow()
    registerIpc({
      vaultStore,
      setAlwaysOnTop,
      getAlwaysOnTop: () => alwaysOnTop.get(),
      getWindowSize: () => ({ ...windowSize }),
      sendToRenderer
    })
    refreshMenu()

    // Automatic backup: only when auto backup is on, data changed since the
    // last backup, and the backup passphrase is in memory for this session.
    autoBackupTimer = setInterval(() => {
      vaultStore.runAutoBackup().catch(() => {})
    }, AUTO_BACKUP_TICK_MS)
    if (typeof autoBackupTimer.unref === 'function') autoBackupTimer.unref()
  })

  // On quit: write one last backup when auto backup is on and data changed.
  app.on('before-quit', (event) => {
    if (quitting || !vaultStore) return
    if (vaultStore.isUnlocked() && vaultStore.backupDue()) {
      event.preventDefault()
      quitting = true
      vaultStore
        .runAutoBackup()
        .catch(() => {})
        .finally(() => app.quit())
    }
  })

  app.on('will-quit', () => {
    if (autoBackupTimer) clearInterval(autoBackupTimer)
    vaultStore?.stop()
    vaultStore?.lock()
  })

  app.on('window-all-closed', () => {
    app.quit()
  })
}
