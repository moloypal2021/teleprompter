// Teleprompter settings: defaults, limits and validation. Shared by main and renderer.

export const SETTING_LIMITS = Object.freeze({
  speed: Object.freeze({ min: 10, max: 400, step: 10, fallback: 80 }),
  fontSize: Object.freeze({ min: 24, max: 160, step: 4, fallback: 72 }),
  columnWidth: Object.freeze({ min: 40, max: 100, step: 5, fallback: 80 })
})

export const DEFAULT_SETTINGS = Object.freeze({
  speed: SETTING_LIMITS.speed.fallback,
  fontSize: SETTING_LIMITS.fontSize.fallback,
  columnWidth: SETTING_LIMITS.columnWidth.fallback,
  alwaysOnTop: false
})

/**
 * Clamp a numeric setting to its allowed range.
 * Returns null when the key is unknown or the value is not a finite number.
 */
export function clampNumber(key, value) {
  const limit = SETTING_LIMITS[key]
  if (!limit) return null
  const isEmptyString = typeof value === 'string' && value.trim() === ''
  if (isEmptyString || value === null || typeof value === 'boolean') return null
  const number = Number(value)
  if (!Number.isFinite(number)) return null
  return Math.min(limit.max, Math.max(limit.min, Math.round(number)))
}

/**
 * Build a complete settings object from untrusted input.
 * Missing or invalid values fall back to `base`.
 */
export function normalizeSettings(input, base = DEFAULT_SETTINGS) {
  const source = input && typeof input === 'object' ? input : {}
  return {
    speed: clampNumber('speed', source.speed) ?? base.speed,
    fontSize: clampNumber('fontSize', source.fontSize) ?? base.fontSize,
    columnWidth: clampNumber('columnWidth', source.columnWidth) ?? base.columnWidth,
    alwaysOnTop:
      typeof source.alwaysOnTop === 'boolean' ? source.alwaysOnTop : base.alwaysOnTop
  }
}
