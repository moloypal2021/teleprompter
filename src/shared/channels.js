// IPC channel names shared by the main process and the preload script.
// The main process only registers handlers for channels in ALLOWED_INVOKE_CHANNELS.

export const CHANNELS = Object.freeze({
  SCRIPTS_LIST: 'scripts:list',
  SCRIPTS_CREATE: 'scripts:create',
  SCRIPTS_UPDATE: 'scripts:update',
  SCRIPTS_DELETE: 'scripts:delete',

  SETTINGS_GET: 'settings:get',
  SETTINGS_SET: 'settings:set',

  WINDOW_MINIMIZE: 'window:minimize',
  WINDOW_TOGGLE_MAXIMIZE: 'window:toggle-maximize',
  WINDOW_CLOSE: 'window:close',
  WINDOW_IS_MAXIMIZED: 'window:is-maximized',
  WINDOW_DRAG_START: 'window:drag-start',
  WINDOW_MOVE_BY: 'window:move-by',
  WINDOW_STATE_CHANGED: 'window:state-changed',

  ALWAYS_ON_TOP_SET: 'always-on-top:set',
  ALWAYS_ON_TOP_GET: 'always-on-top:get',
  ALWAYS_ON_TOP_CHANGED: 'always-on-top:changed',

  MENU_COMMAND: 'menu:command'
})

export const ALLOWED_INVOKE_CHANNELS = Object.freeze([
  CHANNELS.SCRIPTS_LIST,
  CHANNELS.SCRIPTS_CREATE,
  CHANNELS.SCRIPTS_UPDATE,
  CHANNELS.SCRIPTS_DELETE,
  CHANNELS.SETTINGS_GET,
  CHANNELS.SETTINGS_SET,
  CHANNELS.WINDOW_MINIMIZE,
  CHANNELS.WINDOW_TOGGLE_MAXIMIZE,
  CHANNELS.WINDOW_CLOSE,
  CHANNELS.WINDOW_IS_MAXIMIZED,
  CHANNELS.WINDOW_DRAG_START,
  CHANNELS.WINDOW_MOVE_BY,
  CHANNELS.ALWAYS_ON_TOP_SET,
  CHANNELS.ALWAYS_ON_TOP_GET
])
