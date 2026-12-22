/** Text for the status bar. Pure, so the tests need no DOM. */

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB']

/**
 * `1.2 MB`. Decimal units, never 3 digits: from 100 of a unit, the next one
 * (`123.4 KB` is `0.1 MB`). 1 decimal below 10, none above.
 */
export function formatBytes(bytes: number): string {
  let value = bytes
  let unit = 0
  for (;;) {
    const digits = value >= 10 || (unit === 0 && value >= 1) || value === 0 ? 0 : 1
    let text = value.toFixed(digits)
    // Rounding can make 10 of 9.96: 10 takes no decimal.
    if (digits === 1 && Number(text) >= 10) text = value.toFixed(0)
    // Rounding can make 3 digits (99.6 → 100): that is the next unit too.
    if (Number(text) < 100 || unit === UNITS.length - 1) return `${text} ${UNITS[unit]}`
    value /= 1000
    unit += 1
  }
}

/**
 * `001` and `KB/s`. Always 3 whole digits, zero-padded, so a rate that changes
 * every second keeps its width. From 1000 of a unit, after rounding, the next
 * one: `999.6 KB/s` is `001 MB/s`. Apart, so a badge can hold the digits still
 * and the unit at its right edge.
 */
export function rateParts(bytesPerSecond: number): { digits: string; unit: string } {
  // No rate is below 0, and NaN is none at all; +Infinity is the top, 999 TB/s.
  let value = bytesPerSecond > 0 ? bytesPerSecond : 0
  let unit = 0
  while (Math.round(value) >= 1000 && unit < UNITS.length - 1) {
    value /= 1000
    unit += 1
  }
  return { digits: String(Math.min(Math.round(value), 999)).padStart(3, '0'), unit: `${UNITS[unit]}/s` }
}

/** `001 KB/s`: the 2 parts of `rateParts`, in 1 text. */
export function formatRate(bytesPerSecond: number): string {
  const { digits, unit } = rateParts(bytesPerSecond)
  return `${digits} ${unit}`
}

export function transportLabel(transport: string): string {
  switch (transport) {
    case 'webrtc':
      return 'WebRTC'
    case 'relay':
      return 'relay'
    case 'ip':
      return 'direct'
    default:
      return transport
  }
}

export function formatRtt(ms: number): string {
  return `${Math.round(ms)} ms`
}

/** The mode of a share, in a word: `live` or `snapshot`. */
export function modeWord(live: boolean): string {
  return live ? 'live' : 'snapshot'
}

/** What the mode means, for its InfoTip. */
export function modeText(live: boolean): string {
  return live
    ? 'Live: each request reads the file as it is on disk now.'
    : 'Snapshot: the files as they were when you picked them.'
}
