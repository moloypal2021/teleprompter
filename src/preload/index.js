// Sandboxed preload. Exposes a small, fixed API to the renderer.
import { contextBridge, ipcRenderer } from 'electron'
import { CHANNELS } from '../shared/channels.js'

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api = {
  auth: {
    status: () => ipcRenderer.invoke(CHANNELS.AUTH_STATUS),
    create: (input) => ipcRenderer.invoke(CHANNELS.AUTH_CREATE, input),
    unlock: (password) => ipcRenderer.invoke(CHANNELS.AUTH_UNLOCK, { password }),
    lock: () => ipcRenderer.invoke(CHANNELS.AUTH_LOCK),
    changePassword: (currentPassword, newPassword) =>
      ipcRenderer.invoke(CHANNELS.AUTH_CHANGE_PASSWORD, { currentPassword, newPassword }),
    reset: (password) => ipcRenderer.invoke(CHANNELS.AUTH_RESET, { password }),
    activity: () => ipcRenderer.invoke(CHANNELS.AUTH_ACTIVITY),
    onLocked: (callback) => subscribe(CHANNELS.AUTH_LOCKED, callback)
  },
  data: {
    get: () => ipcRenderer.invoke(CHANNELS.DATA_GET),
    mutate: (action, payload) => ipcRenderer.invoke(CHANNELS.DATA_MUTATE, action, payload),
    export: () => ipcRenderer.invoke(CHANNELS.DATA_EXPORT),
    import: () => ipcRenderer.invoke(CHANNELS.DATA_IMPORT),
    importApply: (token, mode) => ipcRenderer.invoke(CHANNELS.DATA_IMPORT_APPLY, { token, mode }),
    example: () => ipcRenderer.invoke(CHANNELS.DATA_EXAMPLE)
  },
  settings: {
    get: () => ipcRenderer.invoke(CHANNELS.SETTINGS_GET),
    set: (patch) => ipcRenderer.invoke(CHANNELS.SETTINGS_SET, patch)
  },
  files: {
    pickImage: () => ipcRenderer.invoke(CHANNELS.FILES_PICK_IMAGE),
    pickVideo: () => ipcRenderer.invoke(CHANNELS.FILES_PICK_VIDEO),
    pickFolder: () => ipcRenderer.invoke(CHANNELS.FILES_PICK_FOLDER),
    pickBackup: () => ipcRenderer.invoke(CHANNELS.FILES_PICK_BACKUP),
    readImage: (path) => ipcRenderer.invoke(CHANNELS.FILES_READ_IMAGE, path),
    check: (path) => ipcRenderer.invoke(CHANNELS.FILES_CHECK, path)
  },
  youtube: {
    connect: (channelId) => ipcRenderer.invoke(CHANNELS.YT_CONNECT, channelId),
    disconnect: (channelId) => ipcRenderer.invoke(CHANNELS.YT_DISCONNECT, channelId),
    upload: (payload) => ipcRenderer.invoke(CHANNELS.YT_UPLOAD, payload),
    onProgress: (callback) => subscribe(CHANNELS.YT_PROGRESS, callback)
  },
  backup: {
    chooseFolder: () => ipcRenderer.invoke(CHANNELS.BACKUP_CHOOSE_FOLDER),
    testFolder: () => ipcRenderer.invoke(CHANNELS.BACKUP_TEST_FOLDER),
    setPassphrase: (passphrase) => ipcRenderer.invoke(CHANNELS.BACKUP_SET_PASSPHRASE, passphrase),
    now: (passphrase) => ipcRenderer.invoke(CHANNELS.BACKUP_NOW, passphrase),
    list: () => ipcRenderer.invoke(CHANNELS.BACKUP_LIST),
    preview: (name, passphrase) => ipcRenderer.invoke(CHANNELS.BACKUP_PREVIEW, { name, passphrase }),
    apply: (token, mode) => ipcRenderer.invoke(CHANNELS.BACKUP_APPLY, { token, mode }),
    syncCheck: () => ipcRenderer.invoke(CHANNELS.BACKUP_SYNC_CHECK),
    previewFile: (path, passphrase) =>
      ipcRenderer.invoke(CHANNELS.BACKUP_PREVIEW_FILE, { path, passphrase }),
    restoreLogin: (payload) => ipcRenderer.invoke(CHANNELS.BACKUP_RESTORE_LOGIN, payload)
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
