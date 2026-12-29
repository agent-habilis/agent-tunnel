import { expect, test } from 'bun:test'
import { Window } from 'happy-dom'

import { commaColor, standalone } from './index.ts'

const view = new Window() as unknown as typeof globalThis & globalThis.Window

test('colours get commas', () => {
  expect(commaColor(' rgb(44 44 46)')).toBe('rgb(44, 44, 46)')
  expect(commaColor('rgb(84 84 88 / 0.5)')).toBe('rgba(84, 84, 88, 0.5)')
  expect(commaColor('#fff')).toBe('#fff')
})

test('a drawing gets the size of its viewBox', () => {
  const drawn = standalone('<svg width="100%" style="max-width: 9px" viewBox="0 0 300 120"><g></g></svg>', view)!
  expect([drawn.width, drawn.height]).toEqual([300, 120])
  expect(drawn.svg).toContain('width="300"')
  expect(drawn.svg).not.toContain('max-width')
  expect(standalone('<p>no drawing</p>', view)).toBeNull()
  expect(standalone('<svg viewBox="0 0 0 0"></svg>', view)).toBeNull()
})
