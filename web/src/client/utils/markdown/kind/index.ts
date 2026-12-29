/** Which answers are shown as rendered Markdown. */

/**
 * Past this length of its text, in UTF-16 units, a file shows raw until its
 * reader asks: parsing and drawing it takes long.
 */
export const RENDERED_MAX_LENGTH = 512 * 1024

const NAME = /\.(md|markdown)$/i

export function isMarkdownName(name: string): boolean {
  return NAME.test(name)
}

/**
 * `name` with an answer of `contentType`: text that says so. A server that
 * answers HTML for a `.md` path already renders it, and is left alone. The
 * providers know no type for `.markdown`, so it is taken by its name.
 */
export function isMarkdown(name: string, contentType: string | null): boolean {
  if (!isMarkdownName(name)) return false
  const type = (contentType ?? '').split(';', 1)[0]!.trim().toLowerCase()
  if (type === 'application/octet-stream') return /\.markdown$/i.test(name)
  return type === 'text/plain' || type === 'text/markdown' || type === 'text/x-markdown'
}

/** Whether an answer of `disposition` is to be saved, not shown. */
export function isDownload(disposition: string | null): boolean {
  return /^\s*attachment/i.test(disposition ?? '')
}

/**
 * The name an attachment asks to be saved under, `filename*` before `filename`,
 * or else `fallback`. Only its last part: no path.
 */
export function downloadName(disposition: string | null, fallback: string): string {
  const text = disposition ?? ''
  let name: string | undefined
  const extended = /;\s*filename\*\s*=\s*utf-8''([^;]*)/i.exec(text)?.[1]
  try {
    if (extended) name = decodeURIComponent(extended.trim())
  } catch {
    // Not what it says: the plain one.
  }
  const plain = /;\s*filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]*))/i.exec(text)
  name ||= plain?.[1]?.replace(/\\(.)/g, '$1') ?? plain?.[2]?.trim()
  return name?.split(/[/\\]/).at(-1)?.replace(/^\.+/, '') || fallback
}
