/**
 * The Rendered / Raw choice lives in the fragment: it never reaches a server,
 * so a `port` site's own query stays as it is. No heading id has a `~`.
 */
export const RAW_HASH = '#~raw'

export function isRaw(hash: string): boolean {
  return hash === RAW_HASH
}

/** The id that a fragment names in the sanitized page, where every id of the file has this prefix. */
export function targetId(hash: string): string | null {
  if (hash.length < 2 || isRaw(hash)) return null
  let name = hash.slice(1)
  try {
    name = decodeURIComponent(name)
  } catch {
    // A lone `%`: as it is.
  }
  return name.startsWith('user-content-') ? name : `user-content-${name}`
}
