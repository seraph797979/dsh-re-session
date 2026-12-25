/**
 * Shared policy for large-content protection (media reads + oversized writes).
 * One master switch; it is active only while the token guard is enabled.
 * The switch defaults to ON, so an enabled token guard always activates the
 * whole large-content path (independent of soft/hard/fuse thresholds).
 */

export const LARGE_CONTENT_DEFAULTS = Object.freeze({
  enabled: true,
  maxImageBytes: 8 * 1024 * 1024,
  maxPdfBytes: 10 * 1024 * 1024,
  maxWriteBytes: 32 * 1024,
})

export function normalizeLargeContent(input) {
  const value = input !== null && typeof input === 'object' ? input : {}
  return {
    enabled: value.enabled !== false,
    maxImageBytes: positive(value.maxImageBytes, LARGE_CONTENT_DEFAULTS.maxImageBytes),
    maxPdfBytes: positive(value.maxPdfBytes, LARGE_CONTENT_DEFAULTS.maxPdfBytes),
    maxWriteBytes: positive(value.maxWriteBytes, LARGE_CONTENT_DEFAULTS.maxWriteBytes),
  }
}

function positive(value, fallback) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback
}

/** Large-content protection is on exactly when the master switch and token guard are both enabled. */
export function largeContentActive(controls, tokenGuardConfig) {
  const master = controls.read().largeContent
  return master?.enabled !== false && tokenGuardConfig?.enabled !== false
}
