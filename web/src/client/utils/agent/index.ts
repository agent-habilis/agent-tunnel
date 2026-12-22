/**
 * What a viewer runs, `Safari · iPad`, for the sharer's dashboard. The
 * viewer's page computes it and sends it with each request, in
 * `VIEWER_HEADER`: a service worker cannot read `user-agent`.
 */

/** The header: `agent_tunnel_proto::VIEWER_HEADER`. The provider of a local server drops it. */
export const VIEWER_HEADER = 'agent-tunnel-viewer'

function browserOf(ua: string): string {
  if (/Edg\//.test(ua)) return 'Edge'
  if (/OPR\//.test(ua)) return 'Opera'
  if (/Firefox\/|FxiOS\//.test(ua)) return 'Firefox'
  if (/Chrome\/|CriOS\//.test(ua)) return 'Chrome'
  if (/Safari\//.test(ua)) return 'Safari'
  return 'Browser'
}

/** `touch`: points of touch the screen takes. An iPad says Macintosh, and only touch tells it apart. */
function systemOf(ua: string, touch: number): string {
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && touch > 1)) return 'iPad'
  if (/Android/.test(ua)) return 'Android'
  if (/Macintosh|Mac OS X/.test(ua)) return 'macOS'
  if (/Windows/.test(ua)) return 'Windows'
  if (/CrOS/.test(ua)) return 'ChromeOS'
  if (/Linux/.test(ua)) return 'Linux'
  return 'unknown'
}

export function agentLabel(ua: string, touch: number): string {
  return `${browserOf(ua)} · ${systemOf(ua, touch)}`
}
