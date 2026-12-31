import { micromark } from 'micromark'
import { frontmatter } from 'micromark-extension-frontmatter'
import { gfm, gfmHtml } from 'micromark-extension-gfm'
import type { CompileContext, HtmlExtension } from 'micromark-util-types'

import { maths, mathsHtml } from '../maths/syntax.ts'

declare module 'micromark-util-types' {
  interface TokenTypeMap {
    yaml: 'yaml'
  }
}

export type Parsed = {
  html: string
  /** The YAML at the top of the file, without its fences, or `null`. */
  frontMatter: string | null
}

/**
 * CommonMark and GitHub's additions, as HTML. Raw HTML stays: the sanitizer
 * decides what of it is kept. No `user-content-` here, on footnotes either:
 * the sanitizer alone adds it.
 */
export function parse(source: string): Parsed {
  let frontMatter: string | null = null
  const captureFrontMatter: HtmlExtension = {
    enter: {
      yaml(this: CompileContext, token) {
        frontMatter = this.sliceSerialize(token).replace(/^---[ \t]*(?:\r\n?|\n)|(?:\r\n?|\n)?---[ \t]*$/g, '')
        this.buffer()
      },
    },
    exit: {
      yaml(this: CompileContext) {
        this.resume()
        // No line break of its own.
        this.setData('slurpOneLineEnding', true)
      },
    },
  }
  const html = micromark(source, {
    allowDangerousHtml: true,
    extensions: [frontmatter(), gfm(), maths(source)],
    htmlExtensions: [captureFrontMatter, gfmHtml({ clobberPrefix: '' }), mathsHtml()],
  })
  return { html, frontMatter }
}
