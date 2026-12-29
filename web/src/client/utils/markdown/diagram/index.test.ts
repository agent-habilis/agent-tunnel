import { expect, test } from 'bun:test'
import { Window } from 'happy-dom'

import { clampZoom, commaColor, standalone, stepOut, tooSlow, ZOOM_MAX } from './index.ts'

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

test('a slow layout is bounded, others are not by this', () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `set A${i}`)
  expect(tooSlow(['venn-beta', ...lines(40)].join('\n'))).toBe(true)
  expect(tooSlow(`---\ntitle: x\n---\n  venn-beta;${lines(40).join(';')}`)).toBe(true)
  expect(tooSlow(['swimlane-beta LR', ...lines(100)].join('\n'))).toBe(true)
  expect(tooSlow(['---', 'config:', '  layout: swimlane', '---', 'flowchart LR', ...lines(100)].join('\n'))).toBe(true)
  expect(tooSlow(['venn-beta', ...lines(10)].join('\n'))).toBe(false)
  expect(tooSlow(['flowchart LR', ...lines(100)].join('\n'))).toBe(false)
})

test('a zoom stays between the fitted size and the largest', () => {
  expect([clampZoom(0.2), clampZoom(1.0000001), clampZoom(2), clampZoom(99)]).toEqual([1, 1, 2, ZOOM_MAX])
  expect([clampZoom(1.01), stepOut(1.55), stepOut(3)]).toEqual([1.01, 1, 2])
})
