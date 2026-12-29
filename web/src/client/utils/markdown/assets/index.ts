/**
 * Where this build's Markdown renderer is served: the entry under a stable
 * name, its chunks under hashed ones. The service worker and the shell leave
 * exactly these files alone; anything else at these paths is the shared site's.
 */
export const OWN_DIRECTORY = '/_agent-tunnel/'

export const MARKDOWN_ENTRY = `${OWN_DIRECTORY}markdown.js`

/** The `<meta>` of the shell page that lists the files, space-separated. */
export const FILES_META = 'agent-tunnel-markdown'

/** The element of a file's own page that holds its source. */
export const SOURCE_ID = 'agent-tunnel-source'

/** The element that shows a Markdown file, around its shadow root. */
export const HOST_TAG = 'agent-tunnel-md'

/** How long a file may be kept unseen while its renderer loads and draws it: 1 clock for both. */
export const HELD_MS = 5000

/** The loading sign that a file's own page has before its renderer runs. */
export const WAIT_ID = 'agent-tunnel-wait'

/**
 * Inline in a file's own page: if the renderer does not load, the source shows
 * at once. The page's policy lets this script run by its hash, and no other.
 */
export const FALLBACK_SCRIPT =
  "addEventListener('error',(e)=>{if(e.target.type==='module')document.documentElement.className='unrendered'},true)"
export const FALLBACK_HASH = 'sha256-gkOqofidAn/cptkTQ31v+3UvLtOUEZPMxmhLv7Q9gxM='
