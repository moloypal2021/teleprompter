// Restores saved window bounds and keeps the window reachable on a display.
import { screen } from 'electron'

export const MIN_WIDTH = 480
export const MIN_HEIGHT = 360

const DEFAULT_WIDTH = 1120
const DEFAULT_HEIGHT = 760

// How much of the window must overlap a display to count as reachable.
const MIN_VISIBLE_WIDTH = 120
const MIN_VISIBLE_HEIGHT = 80

function clampSize(value, fallback, minimum) {
  if (!Number.isFinite(value)) return fallback
  return Math.max(minimum, Math.round(value))
}

function isReachableOnSomeDisplay(bounds) {
  return screen.getAllDisplays().some((display) => {
    const area = display.workArea
    const overlapX =
      Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x)
    const overlapY =
      Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y)
    return overlapX >= MIN_VISIBLE_WIDTH && overlapY >= MIN_VISIBLE_HEIGHT
  })
}

/**
 * Turn the saved window state into BrowserWindow options.
 * When the saved position is off all displays, no x/y is returned so that
 * Electron centers the window on the primary display.
 */
export function resolveWindowState(saved) {
  const width = clampSize(saved?.width, DEFAULT_WIDTH, MIN_WIDTH)
  const height = clampSize(saved?.height, DEFAULT_HEIGHT, MIN_HEIGHT)
  const maximized = saved?.maximized === true

  if (!Number.isFinite(saved?.x) || !Number.isFinite(saved?.y)) {
    return { bounds: { width, height }, maximized, positioned: false }
  }

  const bounds = { x: Math.round(saved.x), y: Math.round(saved.y), width, height }
  if (!isReachableOnSomeDisplay(bounds)) {
    return { bounds: { width, height }, maximized, positioned: false }
  }
  return { bounds, maximized, positioned: true }
}

/**
 * A frameless window with thickFrame reports an outer size a few pixels larger
 * than the size it was created with. This returns that difference so it can be
 * subtracted again when the bounds are saved, which keeps the size stable over
 * many launches.
 */
export function sizeCorrectionFor(actualBounds, intendedBounds) {
  return {
    width: Math.max(0, actualBounds.width - intendedBounds.width),
    height: Math.max(0, actualBounds.height - intendedBounds.height)
  }
}

/** Window state to store on close, without the thick-frame difference. */
export function toStoredWindowState(normalBounds, correction, maximized) {
  return {
    x: normalBounds.x,
    y: normalBounds.y,
    width: Math.max(MIN_WIDTH, normalBounds.width - correction.width),
    height: Math.max(MIN_HEIGHT, normalBounds.height - correction.height),
    maximized: Boolean(maximized)
  }
}
