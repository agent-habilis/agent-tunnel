/**
 * What a viewer has received, for the cards of a listing: the total, and the
 * rate of the last minute in bars, as the dashboard's Transfer card keeps what
 * a share has sent.
 */

/** The bars of the graph: 1 per 4 s, the last minute. */
export const BARS = 15
export const SECONDS_PER_BAR = 4

export type Transfer = {
  /** Bytes received since the page opened. */
  readonly received: number
  /** Bytes per second of each bar, oldest first. */
  readonly bars: readonly number[]
  /** Seconds sampled, and the bytes of the bar being filled. */
  readonly seconds: number
  readonly filling: number
}

export function emptyTransfer(): Transfer {
  return { received: 0, bars: Array<number>(BARS).fill(0), seconds: 0, filling: 0 }
}

/** `transfer` after 1 more second, in which `bytes` came. */
export function sampled(transfer: Transfer, bytes: number): Transfer {
  const seconds = transfer.seconds + 1
  const filling = transfer.filling + bytes
  const full = seconds % SECONDS_PER_BAR === 0
  return {
    received: transfer.received + bytes,
    bars: full ? [...transfer.bars.slice(1), filling / SECONDS_PER_BAR] : transfer.bars,
    seconds,
    filling: full ? 0 : filling,
  }
}

/** The highest rate of the last minute, in bytes per second. */
export function peakOf(transfer: Transfer): number {
  return Math.max(...transfer.bars)
}
