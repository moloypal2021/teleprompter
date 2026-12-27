// Pure scroll math for the prompter. Kept separate so it is easy to test.

// A frame longer than this (for example after the window was hidden) counts as
// this long, so the text never jumps far ahead.
export const MAX_FRAME_DT_MS = 250

/**
 * Move a scroll position by one animation frame.
 * The distance depends only on speed (px per second) and elapsed time,
 * not on the number of frames, so the result is frame-rate independent.
 *
 * @param {number} position current scrollTop in px
 * @param {number} speed px per second
 * @param {number} elapsedMs milliseconds since the previous frame
 * @param {number} maxScroll largest valid scrollTop in px
 * @returns {{ position: number, atEnd: boolean }}
 */
export function stepScroll(position, speed, elapsedMs, maxScroll) {
  const seconds = Math.min(Math.max(elapsedMs, 0), MAX_FRAME_DT_MS) / 1000
  const limit = Math.max(0, maxScroll)
  const next = position + speed * seconds
  if (next >= limit) return { position: limit, atEnd: true }
  return { position: next, atEnd: false }
}
