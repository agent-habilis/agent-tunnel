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
/** Not a line of `>`: far enough in, it goes on with a title. */
const BLANK = /^[ \t]*$/
/** A whole definition on 1 line, so plain that the next `[` line can not be part of it. */
const LABEL = String.raw`\[(?:[^[\]\\]|\\.)*\]:[ \t]*`
/** An address, and its title if it has a whole one. */
const ADDRESS = String.raw`(?:<[^<>\\]*>|[^ \t<\\][^ \t\\]*)(?:[ \t]+(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^()\\]|\\.)*\)))?[ \t]*$`
const COMPLETE = new RegExp(`^${LABEL}${ADDRESS}`)
/** A definition whose address is on the next line, and that line, its indent off. */
const LABEL_ONLY = new RegExp(`^${LABEL}$`)
const ADDRESS_ONLY = new RegExp(`^${ADDRESS}`)
/** The longest label micromark takes, line endings not counted. */
const LABEL_MAX = 999
/** A line that can be the one under a table's head. */
const DELIMITER = /^[ \t]*[|:][ \t|:-]*$|^[ \t]*-[ \t|:-]*$/

/**
 * A definition's label from `from` in `line`, `length` characters of it before:
 * `'closed'` where it ends in `]:`, its length so far where it goes on, `null`
 * where it can be no label.
 */
function label(line: string, from: number, length: number): 'closed' | number | null {
  for (let at = from; at < line.length; at++, length++) {
    if (line[at] === ']') return line[at + 1] === ':' ? 'closed' : null
    if (line[at] === '[') return null
    if (line[at] === '\\' && at + 1 < line.length) {
      at++
      length++
    }
    if (length >= LABEL_MAX) return null
  }
  return length
}

/** Whether `source` may parse to far more than it is. */
export function expandsTooFar(source: string): boolean {
  let uses = 0
  for (let at = source.indexOf(']'); at !== -1; at = source.indexOf(']', at + 1)) uses++
  /** The longest block that may be 1 definition. */
  let longest = 0
  /** The length so far of such a block, and whether it is 1 whole line of its own. */
  let block = 0
  let whole = false
  /** Whether the block is 1 line with a label, and may be whole with the next. */
  let half = false
  /** The length of the block's label while no `]:` ended it, `null` after. */
  let open: number | null = null
  /** The columns of the widest table that may be open, and the cells of all of them. */
  let columns = 0
  let cells = 0
  for (const line of source.split(/\r\n?|\n/)) {
    if (BLANK.test(line)) {
      block = columns = 0
      whole = half = false
      open = null
      continue
    }
    cells += columns
    const text = line.replace(CONTAINERS, '')
    if (text.includes('-') && DELIMITER.test(text)) columns = Math.max(columns, text.split('|').length)
    if (whole && text.startsWith('[')) block = 0
    whole = half && ADDRESS_ONLY.test(text)
    half = false
    if (open === null) {
      // What follows a label: its address, its title, more lines.
      if (block > 0) block += line.length + 1
    } else {
      const end = label(text, 0, open)
      // No definition after all. The line that shows it may start 1 of its own.
      if (end === null) block = 0
      else block += line.length + 1
      open = typeof end === 'number' ? end : null
    }
    if (block === 0 && text.startsWith('[')) {
      const end = label(text, 1, 0)
      if (end !== null) {
        block = line.length + 1
        open = typeof end === 'number' ? end : null
        whole = COMPLETE.test(text)
        half = LABEL_ONLY.test(text)
      }
    }
    // A block counts once its label has ended: it is no definition before.
    if (open === null) longest = Math.max(longest, block)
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
