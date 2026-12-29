/**
 * The page that shows 1 file of the shared site, dark, as agent-tunnel's
 * pages: an image on black, or text and JSON in a monospaced block. The
 * service worker answers with it when the frame or a file's own tab opens
 * the file, in place of the browser's own page for it: Safari draws text on
 * white, and drops the style of its image page a frame before the next page
 * on Back, both a flash. The file itself is still what any other request
 * gets: an `<img>`, a `fetch`, a download.
 */

import { FALLBACK_SCRIPT, HELD_MS, MARKDOWN_ENTRY, SOURCE_ID, WAIT_ID } from '../markdown/assets/index.ts'

/** Text bigger than this opens as the browser shows it: a page would hold all of it in memory twice. */
export const TEXT_PAGE_MAX_BYTES = 2 * 1024 * 1024

const TEXT_TYPES = ['text/plain', 'text/csv', 'text/tab-separated-values', 'text/markdown', 'application/json']

/**
 * The images that every browser draws in an `<img>`. A TIFF, a HEIC or a
 * JPEG XL is drawn by some only (Safari), so it opens as the file itself:
 * the browser shows it if it can, and saves it if not.
 */
const IMAGE_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/svg+xml',
  'image/bmp',
  'image/x-icon',
]

/** What a file of `contentType` opens as: an image page, a text page, or the file itself. */
export function pageKind(contentType: string | null): 'image' | 'text' | null {
  const type = (contentType ?? '').split(';', 1)[0]!.trim().toLowerCase()
  if (IMAGE_TYPES.includes(type)) return 'image'
  return TEXT_TYPES.includes(type) ? 'text' : null
}

function escape(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)
}

const STYLE = `
:root { color-scheme: dark; }
html, body { margin: 0; min-height: 100%; background: rgb(0 0 0); color: rgb(255 255 255); }
body.image { display: grid; place-items: center; height: 100vh; height: 100dvh; }
img { display: block; max-width: 100%; max-height: 100vh; max-height: 100dvh; object-fit: contain; }
pre { margin: 0; padding: 20px 20px 96px; font: 14px/1.5 ui-monospace, "SF Mono", Menlo, Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
`

function page(title: string, bodyClass: string, body: string): string {
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="color-scheme" content="dark">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    `<title>${escape(title)}</title>`,
    `<style>${STYLE}</style>`,
    '</head>',
    `<body class="${bodyClass}">${body}</body>`,
    '</html>',
    '',
  ].join('\n')
}

/**
 * Until the renderer runs: the source unseen, so it is not seen before the
 * drawing takes its place, and a sign once that takes a moment. At the limit,
 * or if the renderer does not load, the text is what shows.
 */
const UNRENDERED_STYLE =
  `#${SOURCE_ID}{visibility:hidden;animation:reveal 0s ${HELD_MS}ms forwards}` +
  `#${WAIT_ID}{position:fixed;top:max(16px,env(safe-area-inset-top));left:calc(50% - 12px);width:24px;height:24px;box-sizing:border-box;border-radius:50%;border:3px solid rgb(120 120 128 / 0.5);border-top-color:#fff;visibility:hidden;` +
  `animation:reveal 0s .3s forwards,conceal 0s ${HELD_MS}ms forwards,spin .8s linear infinite}` +
  `.unrendered #${SOURCE_ID}{visibility:visible;animation:none}.unrendered #${WAIT_ID}{display:none}` +
  '@keyframes reveal{to{visibility:visible}}@keyframes conceal{to{visibility:hidden}}@keyframes spin{to{transform:rotate(360deg)}}'

/** The page of a Markdown file: its source as text, and the renderer. */
export function markdownPage(name: string, text: string): string {
  // The parser drops 1 line break right after `<pre>`.
  return page(
    name,
    'text',
    `<style>${UNRENDERED_STYLE}</style><script>${FALLBACK_SCRIPT}</script>` +
      `<span id="${WAIT_ID}" role="progressbar" aria-label="Loading"></span>` +
      `<pre id="${SOURCE_ID}">\n${escape(text)}</pre><script type="module" src="${MARKDOWN_ENTRY}"></script>`,
  )
}

/** The page of an image: `src` is the file's URL, relative to the page, which is at that URL. */
export function imagePage(name: string, src: string): string {
  return page(name, 'image', `<img src="${escape(src)}" alt="${escape(name)}">`)
}

/** Text as it is shown: JSON that parses is indented; anything else is as it is. */
export function formatText(contentType: string | null, text: string): string {
  if (!(contentType ?? '').toLowerCase().startsWith('application/json')) return text
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    // Not JSON after all: as it is.
    return text
  }
}

/** The page of a text file (see {@link formatText}). */
export function textPage(name: string, contentType: string | null, text: string): string {
  return page(name, 'text', `<pre>${escape(formatText(contentType, text))}</pre>`)
}
