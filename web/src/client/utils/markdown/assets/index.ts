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

/**
 * Inline in a file's own page: it starts the shell's loading ring before the
 * renderer is in, ends it if the file is left, and if the renderer does not
 * load, shows the source at once. At the limit of a renderer still loading,
 * the style sheet shows the source, and the ring is gone by then: its fade
 * before it. The page's policy lets
 * this script run by its hash, and no other.
 */
export const FALLBACK_SCRIPT =
  'const w=()=>{try{return top.agentTunnelWait}catch{}};w()?.start();' +
  "addEventListener('pagehide',()=>w()?.drop());" +
  "addEventListener('error',(e)=>{if(e.target.type==='module'){document.documentElement.className='unrendered';w()?.drop()}},true);" +
  "setTimeout(()=>document.getElementById('agent-tunnel-source')&&w()?.done(),4850)"
export const FALLBACK_HASH = 'sha256-VxBvXt/eoGHA8gV7tZQ5S6f7y8Rf+FDnH96VEp8prCE='
