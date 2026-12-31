/**
 * The Rendered / Raw choice lives in the fragment: it never reaches a server,
 * so a `port` site's own query stays as it is. No heading id has a `~`.
 */
export const RAW_HASH = '#~raw'

export function isRaw(hash: string): boolean {
  return hash === RAW_HASH
}

/**
 * The ids that a fragment may name in the sanitized page, where every id of
 * the file has this prefix: the best first. 2 for a fragment that starts as the
 * prefix does, which may be written with it or be a heading's own words.
 */
export function targetIds(hash: string): string[] {
  if (hash.length < 2 || isRaw(hash)) return []
  let name = hash.slice(1)
  try {
    name = decodeURIComponent(name)
  } catch {
    // A lone `%`: as it is.
  }
  const prefixed = `user-content-${name}`
  return name.startsWith('user-content-') ? [prefixed, name] : [prefixed]
}

/** What a fragment names in the file: an `id`, or else a `name`. */
export function findTarget(root: Document | ShadowRoot, hash: string): Element | null {
  for (const id of targetIds(hash)) {
    const target = root.getElementById(id) ?? [...root.querySelectorAll('a[name]')].find((a) => a.getAttribute('name') === id)
    if (target) return target
  }
  return null
}
