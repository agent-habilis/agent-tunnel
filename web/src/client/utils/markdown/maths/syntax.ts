/**
 * Maths in Markdown, as GitHub reads it: `$x$`, `` $`x`$ ``, `$$x$$` in a
 * line, and a block between `$$` lines. A price is no maths: a `$` opens none
 * before a space, and closes none after a space or before a digit. Parsed here
 * only; the page draws it.
 */
import { math } from 'micromark-extension-math'
import type { Code, CompileContext, Construct, Extension, HtmlExtension, State, Tokenizer } from 'micromark-util-types'

import { FORMULA_MAX } from './index.ts'

declare module 'micromark-util-types' {
  interface TokenTypeMap {
    mathInline: 'mathInline'
    mathInlineData: 'mathInlineData'
  }
}

const DOLLAR = 36
const BACKTICK = 96
const BACKSLASH = 92

// micromark's codes: under -2 is a line ending, -2 and -1 are a tab's.
const isEnding = (code: Code) => code !== null && code < -2
const isSpace = (code: Code) => code === null || code < 0 || code === 32
const isDigit = (code: Code) => code !== null && code >= 48 && code <= 57

const tokenizeMath: Tokenizer = function (effects, ok, nok) {
  /** The backticks around the maths, `0` if none. */
  let ticks = 0
  /** The dollars around it. */
  let dollars = 1
  /** How many of the closing marks are read. */
  let closing = 0
  let previous: Code = DOLLAR
  let length = 0

  const start: State = (code) => {
    effects.enter('mathInline')
    effects.enter('mathInlineData')
    effects.consume(code)
    return opened
  }
  const opened: State = (code) => {
    if (code === DOLLAR) {
      dollars = 2
      effects.consume(code)
      return inside
    }
    if (code === BACKTICK) return openTicks(code)
    return isSpace(code) ? nok(code) : inside(code)
  }
  const openTicks: State = (code) => {
    if (code !== BACKTICK) return inside(code)
    ticks++
    effects.consume(code)
    return openTicks
  }
  const inside: State = (code) => {
    // No longer than the page draws; and each `$` with no end costs no more.
    if (code === null || ++length > FORMULA_MAX) return nok(code)
    if (isEnding(code)) {
      effects.exit('mathInlineData')
      effects.enter('lineEnding')
      effects.consume(code)
      effects.exit('lineEnding')
      effects.enter('mathInlineData')
      previous = code
      return inside
    }
    if (ticks > 0 ? code === BACKTICK : code === DOLLAR) {
      closing = 0
      return close(code)
    }
    effects.consume(code)
    previous = code
    return code === BACKSLASH && ticks === 0 ? escaped : inside
  }
  const escaped: State = (code) => {
    if (code === null || isEnding(code)) return inside(code)
    effects.consume(code)
    previous = code
    return inside
  }
  const close: State = (code) => {
    if (ticks > 0) {
      if (code === BACKTICK) {
        closing++
        effects.consume(code)
        return close
      }
      if (closing === ticks && code === DOLLAR) {
        effects.consume(code)
        return done
      }
      previous = BACKTICK
      return inside(code)
    }
    if (dollars === 2) {
      if (code === DOLLAR) {
        effects.consume(code)
        return ++closing === 2 ? done : close
      }
      previous = DOLLAR
      return inside(code)
    }
    // A `$` that can not close ends the try: the maths holds no `$` of its own.
    if (isSpace(previous)) return nok(code)
    effects.consume(code)
    return (next: Code) => (isDigit(next) ? nok(next) : done(next))
  }
  const done: State = (code) => {
    effects.exit('mathInlineData')
    effects.exit('mathInline')
    return ok(code)
  }
  return start
}

const inline: Construct = {
  name: 'mathInline',
  tokenize: tokenizeMath,
  // Not the 2nd `$` of a run; an escaped one before it is no part of it.
  previous(code) {
    return code !== DOLLAR || this.events.at(-1)?.[1].type === 'characterEscape'
  },
}

/** A line that is only `$$`, after the marks of a quote or a list item. */
const FENCE = /^([ \t]*(?:(?:>|(?:[-+*]|\d{1,9}[.)])(?=[ \t]))[ \t]*)*)\$\$[ \t]*$/

/**
 * The lines a block of maths may open on: a `$$` of its own with another to
 * close it, later and no less deep in quotes. Without one it stays text, and
 * takes nothing with it. 1 pass, from the end.
 */
export function openingLines(source: string): Set<number> {
  const lines = source.split(/\r\n?|\n/)
  const openings = new Set<number>()
  /** The quote depths that a `$$` further down closes, the deepest last. */
  const closed: number[] = []
  for (let at = lines.length - 1; at >= 0; at--) {
    const line = lines[at]!
    const depth = /^[ \t]*(?:>[ \t]*)*/.exec(line)![0].split('>').length - 1
    // A line less deep ends the quotes below it.
    while (closed.length > 0 && closed.at(-1)! > depth) closed.pop()
    if (!FENCE.test(line)) continue
    if (closed.at(-1) === depth) openings.add(at + 1)
    else closed.push(depth)
  }
  return openings
}

/** The package's block, where `openingLines` lets 1 open. */
function block(source: string): Construct {
  const fenced = math().flow![DOLLAR] as Construct
  const openings = openingLines(source)
  return {
    ...fenced,
    tokenize(effects, ok, nok) {
      return openings.has(this.now().line) ? fenced.tokenize.call(this, effects, ok, nok) : nok
    },
  }
}

export function maths(source: string): Extension {
  return { flow: { [DOLLAR]: block(source) }, text: { [DOLLAR]: inline } }
}

/** What is between the marks of an inline formula, and whether it stands apart. */
export function insideMarks(written: string): { tex: string; display: boolean } {
  const ticks = /^\$(`+)/.exec(written)?.[1]
  if (ticks) return { tex: written.slice(ticks.length + 1, -ticks.length - 1).trim(), display: false }
  const display = written.startsWith('$$')
  return { tex: written.slice(display ? 2 : 1, display ? -2 : -1), display }
}

/** The formulas as code of their own language: the page draws what it can, the rest stays readable. */
export function mathsHtml(): HtmlExtension {
  return {
    enter: {
      mathFlow(this: CompileContext) {
        this.lineEndingIfNeeded()
        this.buffer()
      },
      mathFlowFenceMeta(this: CompileContext) {
        this.buffer()
      },
      // The line endings in it are written apart from the formula.
      mathInline(this: CompileContext) {
        this.buffer()
      },
    },
    exit: {
      mathFlowFence(this: CompileContext) {
        // After the opening fence: its line ending is not part of the formula.
        if (!this.getData('mathFlowOpen')) {
          this.setData('mathFlowOpen', true)
          this.setData('slurpOneLineEnding', true)
        }
      },
      mathFlowFenceMeta(this: CompileContext) {
        this.resume()
      },
      mathFlowValue(this: CompileContext, token) {
        this.raw(this.encode(this.sliceSerialize(token)))
      },
      mathFlow(this: CompileContext) {
        const tex = this.resume().replace(/(?:\r\n|\r|\n)$/, '')
        this.tag(`<pre><code class="language-math">`)
        this.raw(tex)
        this.tag('</code></pre>')
        this.setData('mathFlowOpen')
        this.setData('slurpOneLineEnding')
      },
      mathInline(this: CompileContext, token) {
        this.resume()
        const { tex, display } = insideMarks(this.sliceSerialize(token))
        this.tag(`<code class="language-math-${display ? 'display' : 'inline'}">`)
        this.raw(this.encode(tex))
        this.tag('</code>')
      },
    },
  }
}
