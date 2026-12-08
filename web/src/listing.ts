/**
 * The page for a folder with no `index.html`, in the style of Apache's
 * `mod_autoindex`. `crates/agent-tunnel/src/listing.rs` renders the same
 * page: `fixtures/listing-cases.json` is the shared test table.
 */

export type ListEntry = {
  name: string
  dir: boolean
  /** Bytes. 0 for a folder. */
  size: number
  /** Milliseconds since the Unix epoch, or `null` if not known. */
  modified: number | null
}

/** `path` is the decoded folder path, with its slashes: `/docs/`. */
export function renderListing(path: string, entries: readonly ListEntry[]): string {
  const title = `Index of ${escape(path)}`
  const rule = '<tr><th colspan="3"><hr></th></tr>'
  const rows = entries
    .filter((entry) => !entry.name.startsWith('.'))
    .sort((a, b) => Number(b.dir) - Number(a.dir) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((entry) => {
      const name = entry.dir ? `${entry.name}/` : entry.name
      const href = entry.dir ? `${encodeName(entry.name)}/` : encodeName(entry.name)
      const modified = entry.modified === null ? '-' : formatModified(entry.modified)
      const size = entry.dir ? '-' : formatSize(entry.size)
      return `<tr><td><a href="${href}">${escape(name)}</a></td><td>${modified}</td><td align="right">${size}</td></tr>`
    })
  const parent =
    path === '/' ? [] : ['<tr><td><a href="../">Parent Directory</a></td><td>&nbsp;</td><td align="right">-</td></tr>']
  return [
    '<!DOCTYPE html>',
    '<html>',
    '<head>',
    '<meta charset="utf-8">',
    `<title>${title}</title>`,
    '</head>',
    '<body>',
    `<h1>${title}</h1>`,
    '<table>',
    '<tr><th>Name</th><th>Last modified</th><th>Size</th></tr>',
    rule,
    ...parent,
    ...rows,
    rule,
    '</table>',
    '</body>',
    '</html>',
    '',
  ].join('\n')
}

/**
 * `512`, `4.0K`, `12K`, `1.2M`: 1 decimal below 10 units, as Apache does.
 * Half up, like the Rust side: `toFixed` would round 1.25 to 1.3 and Rust's
 * formatter to 1.2. Each unit is a power of 2, so the division is exact.
 */
export function formatSize(bytes: number): string {
  let unit = 1
  let label = ''
  for (const next of ['K', 'M', 'G', 'T']) {
    if (bytes < unit * 1024) break
    unit *= 1024
    label = next
  }
  if (label === '') return String(bytes)
  const round = (scale: number) => Math.floor((bytes * scale * 2 + unit) / (2 * unit))
  const tenths = round(10)
  return tenths < 100 ? `${Math.floor(tenths / 10)}.${tenths % 10}${label}` : `${round(1)}${label}`
}

/** `2025-12-07 10:00`, in UTC. */
function formatModified(ms: number): string {
  return new Date(ms).toISOString().slice(0, 16).replace('T', ' ')
}

/** Every byte except the unreserved ones: the same set as the Rust side. */
function encodeName(name: string): string {
  return encodeURIComponent(name).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
}

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

function escape(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ENTITIES[char]!)
}
