// Focus-mode extras: the fading hint and the auto-hiding mouse cursor.
const HINT_VISIBLE_MS = 1800
const CURSOR_IDLE_MS = 1500

export function createFocusChrome({ hint }) {
  let hintTimer = 0
  let cursorTimer = 0

  function showHint() {
    hint.classList.add('is-visible')
    window.clearTimeout(hintTimer)
    hintTimer = window.setTimeout(() => {
      hintTimer = 0
      hint.classList.remove('is-visible')
    }, HINT_VISIBLE_MS)
  }

  function hideHint() {
    window.clearTimeout(hintTimer)
    hintTimer = 0
    hint.classList.remove('is-visible')
  }

  function armCursorTimer() {
    window.clearTimeout(cursorTimer)
    cursorTimer = window.setTimeout(() => {
      cursorTimer = 0
      document.body.classList.add('cursor-hidden')
    }, CURSOR_IDLE_MS)
  }

  function startCursorWatch() {
    document.body.classList.remove('cursor-hidden')
    armCursorTimer()
  }

  function stopCursorWatch() {
    window.clearTimeout(cursorTimer)
    cursorTimer = 0
    document.body.classList.remove('cursor-hidden')
  }

  // Only one mousemove listener exists for the whole app lifetime.
  window.addEventListener(
    'mousemove',
    () => {
      if (!document.body.classList.contains('focus-mode')) return
      document.body.classList.remove('cursor-hidden')
      armCursorTimer()
    },
    { passive: true }
  )

  return { showHint, hideHint, startCursorWatch, stopCursorWatch }
}
