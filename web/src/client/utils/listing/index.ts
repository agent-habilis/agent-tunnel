/**
 * The page for a folder with no `index.html`: agent-tunnel's bar, the folder
 * as the title, and a card with a row for each name, in the order of
 * Apache's `mod_autoindex`. `crates/agent-tunnel/src/listing.rs` renders the
 * same page, with the same stylesheet (`listing.css` there):
 * `fixtures/listing-cases.json` is the shared test table.
 */
import css from '../../../../../crates/agent-tunnel/src/listing.css' with { type: 'text' }

export type ListEntry = {
  name: string
  dir: boolean
  /** Bytes. 0 for a folder. */
  size: number
  /** Milliseconds since the Unix epoch, or `null` if not known. */
  modified: number | null
}

/**
 * 1 row of the card: an icon, the name, and when it changed and its size, if
 * known. A file opens in a tab of its own, where the browser shows it as it
 * shows any file; a folder opens in place.
 */
function row(href: string, icon: string, name: string, modified: string, size: string): string {
  const tab = icon === 'file' ? ' target="_blank" rel="noopener"' : ''
  return `<li><a href="${href}"${tab}><span class="i i-${icon}"></span><span class="name">${name}</span><span class="modified">${modified}</span><span class="size">${size}</span></a></li>`
}

/**
 * `path` is the decoded folder path, with its slashes: `/docs/`. A folder
 * hides its dot names; `dotNames` shows them, for files that were each picked.
 */
export function renderListing(path: string, entries: readonly ListEntry[], options: { dotNames?: boolean } = {}): string {
  const title = `Index of ${escape(path)}`
  const rows = entries
    .filter((entry) => options.dotNames || !entry.name.startsWith('.'))
    .sort((a, b) => Number(b.dir) - Number(a.dir) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((entry) => {
      const name = entry.dir ? `${entry.name}/` : entry.name
      const href = entry.dir ? `${encodeName(entry.name)}/` : encodeName(entry.name)
      const modified = entry.modified === null ? '-' : formatModified(entry.modified)
      const size = entry.dir ? '-' : formatSize(entry.size)
      return row(href, entry.dir ? 'folder' : 'file', escape(name), modified, size)
    })
  const parent = path === '/' ? [] : [row('../', 'up', 'Parent Directory', '', '')]
  const empty = rows.length === 0 ? ['<li class="empty">This folder is empty</li>'] : []
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    // Dark from the first byte, before the stylesheet: no white between pages.
    '<meta name="color-scheme" content="dark">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    `<title>${title}</title>`,
    `<style>${css}</style>`,
    '</head>',
    '<body>',
    '<header class="bar"><nav class="bar-box"><span class="brand"><span class="brand-badge"><span class="i i-tram"></span></span>agent-tunnel</span><a class="btn" href="https://github.com/agent-habilis/agent-tunnel" target="_blank" rel="noopener">GitHub</a></nav></header>',
    '<main>',
    // The viewer zips the folder in the browser at a click (utils/folder-zip).
    `<div class="head"><h1>${title}</h1><button class="btn btn--primary" type="button" data-agent-tunnel-download>Download</button></div>`,
    '<ul class="files">',
    ...parent,
    ...rows,
    ...empty,
    '</ul>',
    '</main>',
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
