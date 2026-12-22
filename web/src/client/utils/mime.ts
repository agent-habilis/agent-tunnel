/**
 * The `content-type` for a file, from its extension only. The same table as
 * `crates/agent-tunnel/src/mime.rs`, so a site looks the same from either
 * provider.
 */
const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  json: 'application/json',
  map: 'application/json',
  txt: 'text/plain; charset=utf-8',
  md: 'text/plain; charset=utf-8',
  xml: 'application/xml',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  heic: 'image/heic',
  heif: 'image/heif',
  jxl: 'image/jxl',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  wasm: 'application/wasm',
  pdf: 'application/pdf',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  ogv: 'video/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  oga: 'audio/ogg',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  flac: 'audio/flac',
  csv: 'text/csv; charset=utf-8',
  tsv: 'text/tab-separated-values; charset=utf-8',
  log: 'text/plain; charset=utf-8',
}

export function contentType(name: string): string {
  const dot = name.lastIndexOf('.')
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
  return TYPES[extension] ?? 'application/octet-stream'
}

/**
 * The files a browser shows best as a page of its own: a PDF (iOS draws one
 * in a frame as an image of its first page), a video or a sound (the
 * browser's own player, full screen on iOS), and plain text (reflowed to the
 * screen, not zoomed into a frame).
 */
const OWN_TAB = /\.(pdf|mp4|m4v|mov|webm|ogv|mp3|m4a|aac|wav|oga|ogg|opus|flac|txt|csv|tsv|json|log|md)$/i

/** Whether the file at `path` opens in a tab of its own, not in the viewer's frame. */
export function opensInOwnTab(path: string): boolean {
  return OWN_TAB.test(path)
}
