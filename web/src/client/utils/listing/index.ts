/**
 * The page for a folder with no `index.html`: agent-tunnel's bar, the folder
 * as the title, a card with a row for each name, the 2 cards of the
 * connection, and the agent-habilis footer. The rows are in the order of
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
 * The connection, as the dashboard's Status and Transfer cards show a share:
 * the state and its figures, and the rate of the last minute. On the page
 * from its first paint, so they do not come in after the rows: connected, as
 * the page came through a tunnel, and a dash for each figure. The viewer,
 * which has the tunnel, fills the `data-s` parts (utils/status-cards).
 */
const STATUS =
  '<div class="cards" data-agent-tunnel-status><section class="card" aria-labelledby="h-status"><div class="card-head"><h2 id="h-status">Status</h2><span class="badge" data-s="badge" data-tone="ok"><span class="dot"></span><span data-s="label">connected</span></span></div><dl class="kv"><dt>Name</dt><dd data-s="name">—</dd><dt>Path</dt><dd data-s="path">—</dd><dt>Ping</dt><dd data-s="ping">—</dd><dt>Rate</dt><dd data-s="rate">—</dd><dt>Peak</dt><dd data-s="peak">—</dd><dt>Received</dt><dd data-s="received">—</dd><dt>Mode</dt><dd data-s="mode">—</dd></dl></section><section class="card transfer" aria-labelledby="h-transfer"><div class="card-head"><h2 id="h-transfer">Transfer</h2><span class="badge rate" data-s="rate-badge" title="Download"><span aria-hidden="true">↓</span><span class="rate-figure" data-s="figure"><span class="rate-digits">000</span> <span class="rate-unit">KB/s</span></span></span></div><div class="bars" data-s="bars" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div><div class="card-foot"><span>1 min ago</span><span>now</span></div></section></div>'

/** The footer of every site, as visage's SiteFooter writes it. The test compares them, and has the way to change it. */
const FOOT =
  '<footer class="card row row--wrap row--between site-footer"><a class="row habilis-link" href="https://agent-habilis.com" target="_blank" rel="noopener noreferrer"><svg class="habilis-logo" viewBox="0 0 16 16" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><rect width="16" height="16" rx="3.5" fill="#414141" xmlns="http://www.w3.org/2000/svg"></rect><rect x="2" y="2" width="4" height="12" rx="0.75" fill="#fefefe" xmlns="http://www.w3.org/2000/svg"></rect><path d="M10 7h2v1h-2zM9 8h4v1h-4zM7 9h7v1h-7zM10 10h2v1h-2zM13 10h1v1h-1zM10 11h2v1h-2zM9 12h1v1h-1zM12 12h1v1h-1zM9 13h1v1h-1zM12 13h1v1h-1z" fill="#b8b8b8" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg"></path></svg><span class="stack stack--tight"><span class="strong">agent-habilis</span><span class="label quiet">primitives for agents</span></span></a><nav class="foot-links" aria-label="agent-habilis"><a class="btn btn--sm" href="https://agent-gossip.com" target="_blank" rel="noopener noreferrer">agent-gossip</a><a class="btn btn--sm" href="https://github.com/agent-habilis/agent-graph" target="_blank" rel="noopener noreferrer">agent-graph</a><a class="btn btn--sm" href="https://github.com/agent-habilis/agent-inject" target="_blank" rel="noopener noreferrer">agent-inject</a></nav></footer>'

/**
 * The site's bar (components/site-bar): the brand, Home, Docs and App, which is
 * the open one, as this page is a share. From the root of the host that serves
 * the page, and each in a new tab: out of the frame, and a download that runs
 * here goes on.
 */
const BAR =
  '<header class="bar"><nav class="bar-box" aria-label="Main"><a class="brand" href="/" target="_blank" rel="noopener noreferrer"><svg viewBox="206 172 612 680" aria-hidden="true"><path d="M206 478a306 306 0 0 1 612 0V780a72 72 0 0 1-72 72H278a72 72 0 0 1-72-72Z" fill="#34d166"/><path d="M322 478a190 190 0 0 1 380 0V852H322Z" fill="#0a2113"/><circle cx="427" cy="522.625" r="53.125" fill="#a5f0bb"/><circle cx="597" cy="522.625" r="53.125" fill="#a5f0bb"/></svg>agent-tunnel</a><a class="pill" href="/" target="_blank" rel="noopener noreferrer">Home</a><a class="pill" href="/docs" target="_blank" rel="noopener noreferrer">Docs</a><a class="pill" href="/app" target="_blank" rel="noopener noreferrer" aria-current="true">App</a></nav></header>'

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
 * `path` is the decoded folder path, with its slashes: `/docs/`. `picks`:
 * the entries are files that were each picked, not a folder's. The title is
 * `Files`, as there is no folder to name, and dot names show, which a folder
 * hides.
 */
export function renderListing(path: string, entries: readonly ListEntry[], options: { picks?: boolean } = {}): string {
  const title = options.picks ? 'Files' : `Index of ${escape(path)}`
  const rows = entries
    .filter((entry) => options.picks || !entry.name.startsWith('.'))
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
    '<html lang="en" style="color-scheme:dark;background:#000">',
    '<head>',
    '<meta charset="utf-8">',
    // Dark from the first byte, before the stylesheet: no white between pages.
    '<meta name="color-scheme" content="dark">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    `<title>${title}</title>`,
    `<style>${css}</style>`,
    '</head>',
    '<body>',
    BAR,
    '<main>',
    // The viewer zips the folder in the browser at a click (utils/folder-zip).
    `<div class="head"><h1>${title}</h1><button class="btn btn--primary" type="button" data-agent-tunnel-download>Download</button></div>`,
    '<ul class="files">',
    ...parent,
    ...rows,
    ...empty,
    '</ul>',
    STATUS,
    '</main>',
    FOOT,
    '</body>',
    '</html>',
    '',
  ].join('\n')
}

/**
 * `4.0K`, `12K`, `1.2M`: 1 decimal below 10 units, as Apache does, from K:
 * any bytes at all are at least `1.0K`, so no size takes a unit of its own.
 * Half up, like the Rust side: `toFixed` would round 1.25 to 1.3 and Rust's
 * formatter to 1.2. Each unit is a power of 2, so the division is exact.
 */
export function formatSize(rawBytes: number): string {
  if (rawBytes === 0) return '0K'
  // From K: any bytes at all are at least 1.0K, as the Rust side.
  const bytes = Math.max(rawBytes, 1024)
  let unit = 1024
  let label = 'K'
  for (const next of ['M', 'G', 'T']) {
    if (bytes < unit * 1024) break
    unit *= 1024
    label = next
  }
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
