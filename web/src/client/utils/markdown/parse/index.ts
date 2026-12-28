import { micromark } from 'micromark'
import { gfm, gfmHtml } from 'micromark-extension-gfm'

/**
 * CommonMark and GitHub's additions, as HTML. Raw HTML stays: the sanitizer
 * decides what of it is kept. No `user-content-` here, on footnotes either:
 * the sanitizer alone adds it.
 */
export function parse(source: string): string {
  return micromark(source, {
    allowDangerousHtml: true,
    extensions: [gfm()],
    htmlExtensions: [gfmHtml({ clobberPrefix: '' })],
  })
}
