// Sandboxed preload. Exposes a small, fixed API to the renderer.
import { contextBridge, ipcRenderer } from 'electron'
import { CHANNELS } from '../shared/channels.js'

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api = {
  scripts: {
    list: () => ipcRenderer.invoke(CHANNELS.SCRIPTS_LIST),
    create: (input) => ipcRenderer.invoke(CHANNELS.SCRIPTS_CREATE, input),
    update: (id, patch) => ipcRenderer.invoke(CHANNELS.SCRIPTS_UPDATE, id, patch),
    remove: (id) => ipcRenderer.invoke(CHANNELS.SCRIPTS_DELETE, id)
  },
  settings: {
    get: () => ipcRenderer.invoke(CHANNELS.SETTINGS_GET),
    set: (patch) => ipcRenderer.invoke(CHANNELS.SETTINGS_SET, patch)
  },
  window: {
    minimize: () => ipcRenderer.invoke(CHANNELS.WINDOW_MINIMIZE),
    toggleMaximize: () => ipcRenderer.invoke(CHANNELS.WINDOW_TOGGLE_MAXIMIZE),
    close: () => ipcRenderer.invoke(CHANNELS.WINDOW_CLOSE),
    isMaximized: () => ipcRenderer.invoke(CHANNELS.WINDOW_IS_MAXIMIZED),
    dragStart: () => ipcRenderer.invoke(CHANNELS.WINDOW_DRAG_START),
    moveBy: (dx, dy) => ipcRenderer.invoke(CHANNELS.WINDOW_MOVE_BY, dx, dy),
    onStateChange: (callback) => subscribe(CHANNELS.WINDOW_STATE_CHANGED, callback)
  },
  alwaysOnTop: {
    set: (enabled) => ipcRenderer.invoke(CHANNELS.ALWAYS_ON_TOP_SET, enabled),
    get: () => ipcRenderer.invoke(CHANNELS.ALWAYS_ON_TOP_GET),
    onStateChange: (callback) => subscribe(CHANNELS.ALWAYS_ON_TOP_CHANGED, callback)
  },
  menu: {
    onCommand: (callback) => subscribe(CHANNELS.MENU_COMMAND, callback)
  }
}

contextBridge.exposeInMainWorld('api', api)
