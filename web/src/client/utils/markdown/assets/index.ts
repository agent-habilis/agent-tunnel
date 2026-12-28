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
