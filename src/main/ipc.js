// IPC handlers. Only channels on the allowlist can be registered.
import { BrowserWindow, ipcMain, screen } from 'electron'
import { ALLOWED_INVOKE_CHANNELS, CHANNELS } from '../shared/channels.js'
import * as db from './store.js'

const ALLOWED = new Set(ALLOWED_INVOKE_CHANNELS)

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

export function registerIpc({ setAlwaysOnTop, getAlwaysOnTop, getWindowSize }) {
  // Scripts
  handle(CHANNELS.SCRIPTS_LIST, () => db.listScripts())
  handle(CHANNELS.SCRIPTS_CREATE, (_win, input) => db.createScript(input))
  handle(CHANNELS.SCRIPTS_UPDATE, (_win, id, patch) => db.updateScript(id, patch))
  handle(CHANNELS.SCRIPTS_DELETE, (_win, id) => db.deleteScript(id))

  // Settings
  handle(CHANNELS.SETTINGS_GET, () => db.getSettings())
  handle(CHANNELS.SETTINGS_SET, (_win, patch) => db.saveSettings(patch))

  // Window controls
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
  //
  // Windows: never move with setPosition/setBounds without a size. At fractional
  // display scales (125%, 175%) Electron reads the bounds rounded outward and
  // writes the larger size back, so the window grows on every move. Moving with
  // setBounds and an explicit intended size keeps the size fixed.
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
