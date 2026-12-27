// Keeps the window above other windows, including fullscreen apps on Windows.
const TOP_LEVEL = 'screen-saver'
const REAPPLY_EVENTS = ['focus', 'blur', 'show', 'restore']

export function setupAlwaysOnTop(win, initiallyEnabled) {
  let enabled = Boolean(initiallyEnabled)

  function apply() {
    if (win.isDestroyed()) return
    if (enabled) win.setAlwaysOnTop(true, TOP_LEVEL)
    else win.setAlwaysOnTop(false)
  }

  // Windows can drop the top-most flag after focus or display changes, so the
  // flag is set again on the events that are known to reset it.
  function reapply() {
    if (!enabled || win.isDestroyed()) return
    win.setAlwaysOnTop(true, TOP_LEVEL)
  }

  for (const eventName of REAPPLY_EVENTS) {
    win.on(eventName, reapply)
  }

  function set(value) {
    enabled = Boolean(value)
    apply()
    return enabled
  }

  function get() {
    return !win.isDestroyed() && win.isAlwaysOnTop()
  }

  function isEnabled() {
    return enabled
  }

  apply()
  return { set, get, isEnabled }
}
