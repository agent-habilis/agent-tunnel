/** How deep a value is drawn as a table of its own: YAML's aliases can nest without end. */
const DEPTH = 4
const CELLS = 2000

/**
 * The front matter as GitHub shows it: a table, the keys as its head and the
 * values below, a nested value as a table in its cell. Made of text only.
 * `null` if the value is not a map.
 */
export function frontMatterTable(value: unknown, doc: Document): HTMLTableElement | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  let cells = CELLS
  const table = (keys: readonly string[] | null, values: readonly unknown[], depth: number) => {
    const element = doc.createElement('table')
    if (keys) {
      const head = element.createTHead().insertRow()
      for (const key of keys) {
        const cell = doc.createElement('th')
        cell.textContent = key
        head.append(cell)
      }
    }
    const row = element.createTBody().insertRow()
    for (const item of values) {
      if (cells-- <= 0) break
      const cell = row.insertCell()
      if (typeof item !== 'object' || item === null) cell.textContent = String(item ?? '')
      else if (depth >= DEPTH) cell.textContent = '…'
      else if (Array.isArray(item)) cell.append(table(null, item, depth + 1))
      else cell.append(table(Object.keys(item), Object.values(item), depth + 1))
    }
    return element
  }
  const entries = Object.entries(value)
  return entries.length === 0
    ? null
    : table(
        entries.map(([key]) => key),
        entries.map(([, item]) => item),
        0,
      )
}
