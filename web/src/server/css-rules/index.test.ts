import { expect, test } from 'bun:test'

import { rulesFor } from './index.ts'

test('only the rules of the name, out of lists and at-rules, in their order', () => {
  const css = `
    /* .group { not this } */
    :root { --a: 1px; }
    .group > :is(.x, .y):hover { color: red; }
    .glass, .menu, .group--glass { background: blue; }
    @media (hover: hover) { .menu { top: 0 } .group > .x { left: 0 } }
    @media (pointer: coarse) { :root { --a: 2px } }
    @keyframes spin { to { rotate: 1turn } }
  `
  expect(rulesFor(css, '.group')).toBe(
    '.group > :is(.x, .y):hover{color: red;}\n.group--glass{background: blue;}\n@media (hover: hover){.group > .x{left: 0}}',
  )
})

test('a longer name is another class, and a modifier is the same', () => {
  const css = '.group--sm{a:1}\n.grouped{b:2}\n.group-label{c:3}'
  expect(rulesFor(css, '.group')).toBe('.group--sm{a:1}')
})

test('a use that would be lost is an error', () => {
  // Nested in a rule that is not the class's: not read, so not to be dropped in silence.
  expect(() => rulesFor('.bar { .group { a: 1 } }', '.group')).toThrow('used 1 times in the sheet and 0')
})
