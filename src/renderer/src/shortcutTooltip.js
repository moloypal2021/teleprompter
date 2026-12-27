// Shows the shortcut key of a control in a small tooltip after it is hovered.
const SHOW_DELAY_MS = 200
const EDGE_MARGIN = 6
const OFFSET = 6

export function createShortcutTooltip({ root, delay = SHOW_DELAY_MS }) {
  let timer = 0
  let visibleFor = null

  function clearTimer() {
    if (!timer) return
    window.clearTimeout(timer)
    timer = 0
  }

  function hide() {
    clearTimer()
    visibleFor = null
    root.hidden = true
  }

  function place(target) {
    const rect = target.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return false

    const tip = root.getBoundingClientRect()
    let left = rect.left + (rect.width - tip.width) / 2
    left = Math.max(EDGE_MARGIN, Math.min(window.innerWidth - tip.width - EDGE_MARGIN, left))

    // Prefer below the control; flip above when there is no room.
    let top = rect.bottom + OFFSET
    if (top + tip.height > window.innerHeight - EDGE_MARGIN) {
      top = rect.top - tip.height - OFFSET
    }

    root.style.left = `${Math.round(left)}px`
    root.style.top = `${Math.round(Math.max(EDGE_MARGIN, top))}px`
    return true
  }

  function show(target) {
    const key = target.dataset.key
    if (!key) return
    root.textContent = key
    root.hidden = false
    if (!place(target)) {
      root.hidden = true
      return
    }
    visibleFor = target
  }

  function schedule(target) {
    clearTimer()
    if (visibleFor && visibleFor !== target) {
      root.hidden = true
      visibleFor = null
    }
    if (visibleFor === target) return
    timer = window.setTimeout(() => {
      timer = 0
      show(target)
    }, delay)
  }

  for (const target of document.querySelectorAll('[data-key]')) {
    target.addEventListener('pointerenter', () => schedule(target))
    target.addEventListener('pointerleave', hide)
    target.addEventListener('pointerdown', hide)
  }

  window.addEventListener('blur', hide)
  window.addEventListener('resize', hide)

  return { hide }
}
