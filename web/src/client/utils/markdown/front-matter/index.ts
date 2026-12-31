/** How deep a value is drawn as a table of its own: YAML's aliases can nest without end. */
const DEPTH = 4
const CELLS = 2000
/** An alias repeats its text too: how much the whole table may hold. */
const TEXT = 512 * 1024

/**
 * The front matter as GitHub shows it: a table, the keys as its head and the
 * values below, a nested value as a table in its cell. Made of text only.
 * `null` if the value is not a map, or if the limits would drop a part of it:
 * the source says all of it.
 */
export function frontMatterTable(value: unknown, doc: Document): HTMLTableElement | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  let cells = CELLS
  let room = TEXT
  let whole = true
  const fill = (cell: HTMLElement, text: string) => {
    cell.textContent = text.slice(0, Math.max(0, room))
    room -= text.length
    if (room < 0) whole = false
  }
  const table = (keys: readonly string[] | null, values: readonly unknown[], depth: number) => {
    const element = doc.createElement('table')
    if (keys) {
      const head = element.createTHead().insertRow()
      for (const key of keys) {
        if (cells-- <= 0) {
          whole = false
          break
        }
        const cell = doc.createElement('th')
        fill(cell, key)
        head.append(cell)
      }
    }
    const row = element.createTBody().insertRow()
    for (const item of values) {
      if (cells-- <= 0) {
        whole = false
        break
      }
      const cell = row.insertCell()
      if (typeof item !== 'object' || item === null) fill(cell, String(item ?? ''))
      else if (depth >= DEPTH) cell.textContent = '…'
      else if (Array.isArray(item)) cell.append(table(null, item, depth + 1))
      else cell.append(table(Object.keys(item), Object.values(item), depth + 1))
    }
    return element
  }
  const entries = Object.entries(value)
  if (entries.length === 0) return null
  const drawn = table(
    entries.map(([key]) => key),
    entries.map(([, item]) => item),
    0,
  )
  return whole ? drawn : null
}
