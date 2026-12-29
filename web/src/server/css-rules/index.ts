/**
 * The rules of `css` that a selector with the class `name` in it has, in their
 * order, an at-rule around them kept. Of a list of selectors, only those with
 * it. `name` with its modifiers (`--sm`) is the class; a longer name is not.
 * Throws if a use of it is lost on the way, as by CSS this can not read.
 */
export function rulesFor(css: string, name: string): string {
  const whole = new RegExp(`${name.replace(/[.]/g, '\\.')}(?![\\w]|-(?!-))`, 'g')
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const rules = collect(bare, whole)
  const [used, kept] = [bare, rules].map((text) => text.match(whole)?.length ?? 0)
  if (used !== kept) throw new Error(`${name} is used ${used} times in the sheet and ${kept} in its rules`)
  return rules
}

function collect(css: string, name: RegExp): string {
  const rules: string[] = []
  for (let at = 0; at < css.length;) {
    const open = css.indexOf('{', at)
    if (open < 0) break
    let depth = 1
    let end = open + 1
    for (; depth > 0 && end < css.length; end++) depth += css[end] === '{' ? 1 : css[end] === '}' ? -1 : 0
    const prelude = css.slice(at, open).trim()
    const body = css.slice(open + 1, end - 1)
    if (prelude.startsWith('@')) {
      const inner = prelude.startsWith('@keyframes') ? '' : collect(body, name)
      if (inner) rules.push(`${prelude}{${inner}}`)
    } else {
      const mine = selectors(prelude).filter((selector) => selector.search(name) >= 0)
      if (mine.length) rules.push(`${mine.join(',')}{${body.trim()}}`)
    }
    at = end
  }
  return rules.join('\n')
}

/** A list of selectors, apart: the commas of `:is(…)` are not between them. */
function selectors(list: string): string[] {
  const all = ['']
  let depth = 0
  for (const char of list) {
    if (char === '(') depth++
    if (char === ')') depth--
    if (char === ',' && depth === 0) all.push('')
    else all[all.length - 1] += char
  }
  return all.map((selector) => selector.trim())
}
