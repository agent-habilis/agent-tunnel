/**
 * The rules of `css` that a selector with `name` in it has, in their order, an
 * at-rule around them kept. Of a list of selectors, only those with `name`.
 */
export function rulesFor(css: string, name: string): string {
  const rules: string[] = []
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '')
  for (let at = 0; at < bare.length;) {
    const open = bare.indexOf('{', at)
    if (open < 0) break
    let depth = 1
    let end = open + 1
    for (; depth > 0 && end < bare.length; end++) depth += bare[end] === '{' ? 1 : bare[end] === '}' ? -1 : 0
    const prelude = bare.slice(at, open).trim()
    const body = bare.slice(open + 1, end - 1)
    if (prelude.startsWith('@')) {
      const inner = prelude.startsWith('@keyframes') ? '' : rulesFor(body, name)
      if (inner) rules.push(`${prelude}{${inner}}`)
    } else {
      const mine = selectors(prelude).filter((selector) => selector.includes(name))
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
