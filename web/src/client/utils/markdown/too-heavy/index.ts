/**
 * What a file would cost to parse or to draw, told before it is paid. Some
 * small files make HTML of many gigabytes, and HTML that is very long or
 * nested very deep takes the page long to sanitize, change and lay out. Each
 * check here reads its input once: it runs in the parser's worker.
 */
export const HTML_MAX_LENGTH = 2 * 1024 * 1024
export const HTML_MAX_DEPTH = 100
/** A definition is written again at each use of it: how much of that a file may hold. */
export const DEFINITIONS_MAX = 8 * 1024 * 1024
/** A short row of a table is filled up to its columns: how many cells a file's tables may hold. */
export const CELLS_MAX = 500_000

/** The marks of a quote or a list item at the start of a line, and its indent. */
const CONTAINERS = /^[ \t]*(?:(?:>|(?:[-+*]|\d{1,9}[.)])(?=[ \t]))[ \t]*)*/
const BLANK = /^[ \t>]*$/
/** A whole definition on 1 line, so plain that the next `[` line can not be part of it. */
const COMPLETE = /^\[[^[\]\\]*\]:[ \t]*(?:<[^<>\\]*>|[^ \t<\\][^ \t\\]*)(?:[ \t]+(?:"[^"\\]*"|'[^'\\]*'|\([^()\\]*\)))?[ \t]*$/
/** A line a definition can start on: its label ends in `]:`, or goes on to the next line. */
const START = /^\[(?:[^\]\\]|\\.)*(?:\]:|\\?$)/
/** A line that can be the one under a table's head. */
const DELIMITER = /^[ \t]*[|:][ \t|:-]*$|^[ \t]*-[ \t|:-]*$/

/** Whether `source` may parse to far more than it is. */
export function expandsTooFar(source: string): boolean {
  let uses = 0
  for (let at = source.indexOf(']'); at !== -1; at = source.indexOf(']', at + 1)) uses++
  /** The longest block that may be 1 definition. */
  let longest = 0
  /** The length so far of such a block, and whether it is 1 whole line of its own. */
  let block = 0
  let whole = false
  /** The columns of the widest table that may be open, and the cells of all of them. */
  let columns = 0
  let cells = 0
  for (const line of source.split(/\r\n?|\n/)) {
    if (BLANK.test(line)) {
      block = columns = 0
      whole = false
      continue
    }
    cells += columns
    const text = line.replace(CONTAINERS, '')
    if (text.includes('-') && DELIMITER.test(text)) columns = Math.max(columns, text.split('|').length)
    if (whole && text.startsWith('[')) block = 0
    const starts = block === 0 && START.test(text)
    whole = starts && COMPLETE.test(text)
    if (block > 0 || starts) block += line.length + 1
    longest = Math.max(longest, block)
  }
  return uses * longest > DEFINITIONS_MAX || cells > CELLS_MAX
}

/** Elements with no content, and those the next one of the kind closes: neither nests. */
const FLAT = new Set(
  'area base br col embed hr img input link meta source track wbr p li dt dd tr td th thead tbody tfoot option a h1 h2 h3 h4 h5 h6 button nobr'.split(
    ' ',
  ),
)
/** Elements that an end tag of another kind, a `</span>` say, does not reach past. */
const SPECIAL = new Set(
  'address article aside blockquote center details dialog div dl fieldset figure footer form header main menu nav ol pre section summary table ul'.split(
    ' ',
  ),
)
const NAME = /[a-zA-Z][^\s/>]*/y
/** 1 step inside a tag: a quoted value only after its `=`, as HTML reads it. */
const PART = /=[ \t\r\n\f]*(?:"[^"]*"?|'[^']*'?)?|[^=>]+/y

/** The tags of `html`, as HTML finds them: none inside a comment or a value. */
function* tags(html: string): Generator<{ name: string; end: boolean }> {
  for (let at = html.indexOf('<'); at !== -1; at = html.indexOf('<', at)) {
    if (html.startsWith('<!--', at)) {
      const close = html.indexOf('-->', at + 2)
      if (close === -1) return
      at = close + 3
      continue
    }
    const end = html[at + 1] === '/'
    NAME.lastIndex = at + (end ? 2 : 1)
    const name = NAME.exec(html)?.[0]
    if (name === undefined) {
      at++
      continue
    }
    PART.lastIndex = NAME.lastIndex
    let after = PART.lastIndex
    while (PART.test(html)) after = PART.lastIndex
    // A tag with no `>` is none.
    if (html[after] !== '>') return
    yield { name: name.toLowerCase(), end }
    at = after + 1
  }
}

/** Whether the page would take long to draw `html`. A `/` closes nothing in HTML. */
export function tooHeavy(html: string): boolean {
  if (html.length > HTML_MAX_LENGTH) return true
  const open: string[] = []
  for (const { name, end } of tags(html)) {
    if (FLAT.has(name)) continue
    if (!end) {
      open.push(name)
      if (open.length > HTML_MAX_DEPTH) return true
      continue
    }
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i] === name) {
        open.length = i
        break
      }
      if (SPECIAL.has(open[i]!) && !SPECIAL.has(name)) break
    }
  }
  return false
}
