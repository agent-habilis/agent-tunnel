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

const set = (names: string) => new Set(names.split(' '))
/** Elements with no content: they do not nest. */
const VOID = set('area base br col embed hr img input link meta source track wbr')
const HEADINGS = set('h1 h2 h3 h4 h5 h6')
/** Elements that an end tag of another kind, a `</span>` say, does not reach past. */
const SPECIAL = set(
  'address article aside blockquote center details dialog div dl fieldset figure footer form header main menu nav ol pre section summary table ul p li dt dd button h1 h2 h3 h4 h5 h6',
)
/** Those that an end tag of any other kind stops at, and that of a table's part at `table` only. */
const SCOPES = set('table object select template marquee applet caption td th')
const TABLE_PARTS = set('table tbody thead tfoot tr td th caption')

/**
 * The elements that a start tag ends, when one is open above where the search
 * stops: `items` of a list do not nest, nor do rows of a table.
 */
type Ends = { ends: Set<string>; stops: (name: string) => boolean }
const amongBlocks = (name: string) =>
  (SPECIAL.has(name) && name !== 'address' && name !== 'div' && name !== 'p') || SCOPES.has(name)
const inScope = (name: string) => SCOPES.has(name) || name === 'button'
const inTable = (name: string) => name === 'table'
const own = (names: string, stops: Ends['stops']): [string, Ends][] =>
  names.split(' ').map((name) => [name, { ends: set(names), stops }])
const ENDS = new Map<string, Ends>([
  ...own('li', amongBlocks),
  ...own('dt dd', amongBlocks),
  ...own('tr', inTable),
  ...own('td th', inTable),
  ...own('tbody thead tfoot', inTable),
  ...own('a', (name) => SPECIAL.has(name) || SCOPES.has(name)),
  ...own('button', (name) => SCOPES.has(name)),
  ...own('nobr', (name) => SPECIAL.has(name) || SCOPES.has(name)),
  ...own('option', (name) => SPECIAL.has(name) || name === 'select'),
])
/** A block ends the open paragraph. */
const ENDS_P: Ends = { ends: set('p'), stops: inScope }

/** Close the nearest of `ends`, and all that is open in it. */
function close(open: string[], { ends, stops }: Ends): void {
  for (let i = open.length - 1; i >= 0; i--) {
    if (ends.has(open[i]!)) {
      open.length = i
      return
    }
    if (stops(open[i]!)) return
  }
}

const NAME = /[a-zA-Z][^\t\n\f\r />]*/y
/** 1 step inside a tag, as HTML reads it: a space or a `/`, or a name and its value if it has one. */
const PART = /[\t\n\f\r /]+|[^\t\n\f\r />][^\t\n\f\r />=]*(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"[^"]*"?|'[^']*'?|[^\t\n\f\r >]*))?/y
const COMMENT_END = /--!?>/g

/** Where the comment at `at` ends, `-1` if nowhere. `<!-->` and `<!--->` are whole. */
function commentEnd(html: string, at: number): number {
  if (html[at + 4] === '>') return at + 5
  if (html.startsWith('->', at + 4)) return at + 6
  COMMENT_END.lastIndex = at + 4
  return COMMENT_END.test(html) ? COMMENT_END.lastIndex : -1
}

/** The tags of `html`, as HTML finds them: none inside a comment or a value. */
function* tags(html: string): Generator<{ name: string; end: boolean }> {
  for (let at = html.indexOf('<'); at !== -1; at = html.indexOf('<', at)) {
    const end = html[at + 1] === '/'
    NAME.lastIndex = at + (end ? 2 : 1)
    const name = NAME.exec(html)?.[0]
    if (name === undefined) {
      if (html.startsWith('<!--', at)) at = commentEnd(html, at)
      // HTML reads these as a comment too, up to the next `>`.
      else if (end || html[at + 1] === '!' || html[at + 1] === '?') {
        const close = html.indexOf('>', at + 2)
        at = close === -1 ? -1 : close + 1
      } else at++
      if (at === -1) return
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
    if (VOID.has(name)) continue
    if (!end) {
      if (SPECIAL.has(name)) close(open, ENDS_P)
      // A heading ends one that is still the last open.
      if (HEADINGS.has(name) && HEADINGS.has(open.at(-1) ?? '')) open.pop()
      const ends = ENDS.get(name)
      if (ends) close(open, ends)
      open.push(name)
      if (open.length > HTML_MAX_DEPTH) return true
      continue
    }
    const names = HEADINGS.has(name) ? HEADINGS : null
    for (let i = open.length - 1; i >= 0; i--) {
      const each = open[i]!
      if (names ? names.has(each) : each === name) {
        open.length = i
        break
      }
      if (SCOPES.has(each) && (each === 'table' || !TABLE_PARTS.has(name))) break
      if (SPECIAL.has(each) && !SPECIAL.has(name)) break
    }
  }
  return false
}

/**
 * Whether `root` holds elements nested past the limit. The text is counted
 * first, but not every way HTML nests shows in it: these are the nodes.
 */
export function tooDeep(root: ParentNode): boolean {
  const open = [...root.children].map((element) => ({ element, depth: 1 }))
  for (let next = open.pop(); next; next = open.pop()) {
    if (next.depth > HTML_MAX_DEPTH) return true
    for (const element of next.element.children) open.push({ element, depth: next.depth + 1 })
  }
  return false
}
