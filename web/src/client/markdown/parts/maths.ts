/** KaTeX, its sheet and its fonts: loaded only for a file with a formula. */
import katex from 'katex'
import css from 'katex/dist/katex.min.css' with { type: 'text' }

import { katexOptions, splitFonts } from '../../utils/markdown/maths/index.ts'

/** Where each font is served, by its name, from the build. */
declare const KATEX_FONTS: Record<string, string>

const { rules, faces } = splitFonts(css)

/** For a shadow root that shows a formula. */
export const sheet = rules

const added = new WeakSet<Document>()

/** KaTeX's fonts, each fetched when a formula first uses it. */
export function addFonts(view: Window & typeof globalThis): void {
  if (added.has(view.document)) return
  added.add(view.document)
  for (const { family, file, weight, style } of faces) {
    const url = new URL(KATEX_FONTS[file]!, import.meta.url).href
    view.document.fonts.add(new view.FontFace(family, `url("${url}") format("woff2")`, { weight, style }))
  }
}

/** HTML and MathML of `tex`; throws where KaTeX can not read it. */
export function render(tex: string, display: boolean): string {
  return katex.renderToString(tex, { ...katexOptions(tex), displayMode: display, macros: {} })
}
