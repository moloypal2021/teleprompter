// Prompter engine: delta-time auto-scroll, wheel pause/resume and appearance.
import { SETTING_LIMITS, clampNumber } from '../../shared/settings.js'
import { stepScroll } from './scroller.js'

const WHEEL_RESUME_MS = 400
const END_EPSILON = 0.5
const START_EPSILON = 0.5

export function createPrompter({ elements, initial, onChange, drag }) {
  const { stage, text, padTop, padBottom, playButton } = elements

  let speed = initial.speed
  let fontSize = initial.fontSize
  let columnWidth = initial.columnWidth

  let active = false
  let playing = false
  let stoppedAtBoundary = false
  let wheelPaused = false
  let rafId = 0
  let lastTimestamp = 0
  let resumeTimer = 0
  // Scroll position as a float. scrollTop is snapped to device pixels by the
  // browser, so reading it back every frame would lose sub-pixel steps and
  // make the real speed depend on the refresh rate.
  let position = 0

  // ------------------------------------------------------------ layout

  function maxScroll() {
    return Math.max(0, stage.scrollHeight - stage.clientHeight)
  }

  function isAtStart() {
    return stage.scrollTop <= START_EPSILON
  }

  function isAtEnd() {
    return stage.scrollTop >= maxScroll() - END_EPSILON
  }

  function syncPosition() {
    position = stage.scrollTop
  }

  function applyStyle() {
    const root = document.documentElement.style
    root.setProperty('--prompter-font-size', `${fontSize}px`)
    root.setProperty('--prompter-column-width', `${columnWidth}%`)
    if (active) syncPosition()
  }

  // The first line starts at the bottom edge of the stage and the last line
  // can reach the top edge.
  function updatePads() {
    const height = `${stage.clientHeight}px`
    padTop.style.height = height
    padBottom.style.height = height
  }

  function updatePlayButton() {
    const label = playing ? 'Pause' : stoppedAtBoundary ? 'Replay' : 'Play'
    playButton.textContent = label
    playButton.dataset.state = playing ? 'playing' : 'paused'
  }

  // --------------------------------------------------------- scroll loop

  function clearResumeTimer() {
    if (!resumeTimer) return
    window.clearTimeout(resumeTimer)
    resumeTimer = 0
  }

  function stopAtBoundary() {
    playing = false
    wheelPaused = false
    stoppedAtBoundary = true
    clearResumeTimer()
    lastTimestamp = 0
    updatePlayButton()
  }

  function stopLoop() {
    if (rafId) {
      window.cancelAnimationFrame(rafId)
      rafId = 0
    }
    lastTimestamp = 0
  }

  function startLoop() {
    if (rafId) return
    lastTimestamp = 0
    rafId = window.requestAnimationFrame(tick)
  }

  function tick(timestamp) {
    rafId = 0
    if (!active || !playing) {
      lastTimestamp = 0
      return
    }
    if (!lastTimestamp) lastTimestamp = timestamp
    const elapsedMs = timestamp - lastTimestamp
    lastTimestamp = timestamp

    if (!wheelPaused) {
      const result = stepScroll(position, speed, elapsedMs, maxScroll())
      position = result.position
      stage.scrollTop = position
      if (result.atEnd) {
        stopAtBoundary()
        return
      }
    }
    rafId = window.requestAnimationFrame(tick)
  }

  // Wheel events are passive and never cancelled: the browser scrolls the
  // stage itself, so one wheel gesture is counted exactly once here.
  function handleWheel() {
    if (!active || !playing) return
    wheelPaused = true
    clearResumeTimer()
    resumeTimer = window.setTimeout(resumeAfterWheel, WHEEL_RESUME_MS)
  }

  function resumeAfterWheel() {
    resumeTimer = 0
    if (!active || !playing || !wheelPaused) return
    wheelPaused = false
    // Continue from where the wheel left the text.
    syncPosition()
    // Stop if the manual scroll reached the top or the bottom. Otherwise the
    // running loop continues from the current scroll position.
    if (isAtEnd() || isAtStart()) stopAtBoundary()
  }

  // ------------------------------------------------------------- controls

  function play() {
    if (!active) return
    clearResumeTimer()
    wheelPaused = false
    if (isAtEnd()) stage.scrollTop = 0
    syncPosition()
    stoppedAtBoundary = false
    playing = true
    updatePlayButton()
    startLoop()
  }

  function pause() {
    if (!playing) return
    playing = false
    wheelPaused = false
    clearResumeTimer()
    updatePlayButton()
  }

  function togglePlay() {
    if (playing) pause()
    else play()
  }

  function reset() {
    clearResumeTimer()
    stopLoop()
    wheelPaused = false
    playing = false
    stoppedAtBoundary = false
    stage.scrollTop = 0
    position = 0
    updatePlayButton()
  }

  function load(body) {
    clearResumeTimer()
    stopLoop()
    wheelPaused = false
    playing = false
    stoppedAtBoundary = false
    active = true

    text.textContent = body
    stage.scrollTop = 0
    updatePads()
    stage.scrollTop = 0
    position = 0
    updatePlayButton()
  }

  function unload() {
    clearResumeTimer()
    stopLoop()
    wheelPaused = false
    playing = false
    stoppedAtBoundary = false
    active = false
    updatePlayButton()
  }

  /** Put the prompter back into a snapshot taken by isPlaying/getScrollTop. */
  function restore(snapshot) {
    clearResumeTimer()
    stopLoop()
    wheelPaused = false
    playing = false
    stoppedAtBoundary = !snapshot.playing && Boolean(snapshot.stoppedAtBoundary)
    stage.scrollTop = snapshot.scrollTop
    syncPosition()
    updatePlayButton()
    if (snapshot.playing) {
      stoppedAtBoundary = false
      playing = true
      updatePlayButton()
      startLoop()
    }
  }

  function commit(key, value, apply) {
    if (value === null || value === undefined) return
    if (apply) apply(value)
    onChange({ [key]: value })
  }

  function nudgeSpeed(direction) {
    commit('speed', clampNumber('speed', speed + direction * SETTING_LIMITS.speed.step), (next) => {
      speed = next
      updatePlayButton()
    })
  }

  function nudgeFontSize(direction) {
    commit(
      'fontSize',
      clampNumber('fontSize', fontSize + direction * SETTING_LIMITS.fontSize.step),
      (next) => {
        fontSize = next
        applyStyle()
      }
    )
  }

  function nudgeColumnWidth(direction) {
    commit(
      'columnWidth',
      clampNumber('columnWidth', columnWidth + direction * SETTING_LIMITS.columnWidth.step),
      (next) => {
        columnWidth = next
        applyStyle()
      }
    )
  }

  // ---------------------------------------------------------------- wiring

  stage.addEventListener('wheel', handleWheel, { passive: true })

  // Hold the left mouse button anywhere on the stage and move the mouse to
  // move the window. A small threshold keeps clicks from moving the window.
  const DRAG_THRESHOLD_PX = 3
  let dragPointerId = null
  let dragMoved = false
  let dragStartX = 0
  let dragStartY = 0
  let dragLastX = 0
  let dragLastY = 0

  function startDrag(event) {
    if (!active || !drag || event.button !== 0 || dragPointerId !== null) return
    dragPointerId = event.pointerId
    dragMoved = false
    dragStartX = dragLastX = event.screenX
    dragStartY = dragLastY = event.screenY
  }

  function moveDrag(event) {
    if (dragPointerId === null || event.pointerId !== dragPointerId) return
    if ((event.buttons & 1) === 0) {
      endDrag()
      return
    }
    if (!dragMoved) {
      const distance = Math.hypot(event.screenX - dragStartX, event.screenY - dragStartY)
      if (distance < DRAG_THRESHOLD_PX) return
      dragMoved = true
      stage.classList.add('is-dragging')
      drag.start()
      dragLastX = dragStartX
      dragLastY = dragStartY
    }
    const dx = event.screenX - dragLastX
    const dy = event.screenY - dragLastY
    if (dx === 0 && dy === 0) return
    dragLastX = event.screenX
    dragLastY = event.screenY
    drag.move(dx, dy)
  }

  function endDrag() {
    if (dragPointerId === null) return
    dragPointerId = null
    dragMoved = false
    stage.classList.remove('is-dragging')
  }

  stage.addEventListener('pointerdown', startDrag)
  window.addEventListener('pointermove', moveDrag)
  window.addEventListener('pointerup', endDrag)
  window.addEventListener('pointercancel', endDrag)
  window.addEventListener('blur', endDrag)

  const resizeObserver = new ResizeObserver(() => {
    if (!active) return
    updatePads()
    syncPosition()
  })
  resizeObserver.observe(stage)

  applyStyle()
  updatePlayButton()

  return {
    load,
    unload,
    play,
    pause,
    togglePlay,
    reset,
    restore,
    nudgeSpeed,
    nudgeFontSize,
    nudgeColumnWidth,
    isPlaying: () => playing,
    isAtStart,
    isAtEnd,
    isStoppedAtBoundary: () => stoppedAtBoundary,
    getScrollTop: () => stage.scrollTop
  }
}
