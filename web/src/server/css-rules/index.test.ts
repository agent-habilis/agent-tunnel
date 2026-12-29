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
