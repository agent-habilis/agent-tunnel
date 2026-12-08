/** Text for the status bar. Pure, so the tests need no DOM. */

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB']

/** `1.2 MB`. Decimal units, 1 decimal below 10, none above. */
export function formatBytes(bytes: number): string {
  let value = bytes
  let unit = 0
  while (value >= 1000 && unit < UNITS.length - 1) {
    value /= 1000
    unit += 1
  }
  const digits = unit === 0 || value >= 10 ? 0 : 1
  return `${value.toFixed(digits)} ${UNITS[unit]}`
}

export function formatRate(bytesPerSecond: number): string {
  return `${formatBytes(bytesPerSecond)}/s`
}

/** `7f3a…c91e`: enough to tell 2 tunnels apart. */
export function shortHash(hash: string): string {
  if (hash.length <= 9) return hash
  return `${hash.slice(0, 4)}…${hash.slice(-4)}`
}

export function transportLabel(transport: string): string {
  switch (transport) {
    case 'webrtc':
      return 'WebRTC direct'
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
