import { expect, test } from 'bun:test'
import katex from 'katex'

import {
  FORMULA_MAX,
  FORMULA_OUTPUT_MAX,
  FORMULAS_MAX,
  KATEX_OPTIONS,
  katexOptions,
  MATHS_MAX,
  OUTPUT_MAX,
  outputBudget,
  splitFonts,
  withinLimits,
} from './index.ts'

test('a file may hold so many formulas, so long', () => {
  expect(withinLimits([1, FORMULA_MAX, FORMULA_MAX + 1, 1])).toEqual([true, true, false, true])
  expect(withinLimits(Array(FORMULAS_MAX + 1).fill(1)).filter(Boolean)).toHaveLength(FORMULAS_MAX)
  expect(withinLimits(Array(100).fill(FORMULA_MAX)).filter(Boolean)).toHaveLength(MATHS_MAX / FORMULA_MAX)
})

test('KaTeX ends a macro that calls itself, bounds a size, and makes no link', () => {
  const render = (tex: string) => katex.renderToString(tex, { ...KATEX_OPTIONS, macros: {} })
  expect(() => render('\\def\\a{\\a\\a}\\a')).toThrow('expansions')
  expect(render('\\rule{100000em}{100000em}')).not.toContain('100000em;')
  expect(render('\\href{javascript:alert(1)}{x}')).not.toContain('<a ')
  expect(render('\\includegraphics{https://example.com/a.png}')).not.toContain('<img')
})

test('every font of KaTeX is found in its sheet', async () => {
  const css = await Bun.file(Bun.resolveSync('katex/dist/katex.min.css', import.meta.dir)).text()
  const { rules, faces } = splitFonts(css)
  expect(faces).toHaveLength(20)
  expect(faces).toContainEqual({ family: 'KaTeX_Main', weight: '700', style: 'italic', file: 'KaTeX_Main-BoldItalic' })
  expect(rules).not.toContain('@font-face')
  expect(rules).toContain('.katex')
})

test('what KaTeX writes is bounded, however short its source', () => {
  const take = outputBudget()
  expect([take(FORMULA_OUTPUT_MAX), take(FORMULA_OUTPUT_MAX + 1)]).toEqual(['draw', 'leave'])
  expect(take(OUTPUT_MAX)).toBe('stop')
  expect(take(1)).toBe('stop')
})

test('a formula that defines gets few expansions: each may write much', () => {
  const x = (n: number) => 'x'.repeat(n)
  const shapes = [
    String.raw`\def\a{${x(1400)}}\def\b{${String.raw`\a`.repeat(240)}}\b\b\b\b`,
    String.raw`\def\a{${x(950)}}${String.raw`\a`.repeat(500)}`,
    String.raw`\def\a{${x(900)}}\def\b{${String.raw`\a`.repeat(30)}}${String.raw`\b`.repeat(30)}`,
  ]
  for (const tex of shapes) {
    const started = performance.now()
    expect(() => katex.renderToString(tex, { ...katexOptions(tex), macros: {} })).toThrow('expansions')
    expect(performance.now() - started).toBeLessThan(1000)
  }
  for (const command of [
    'def',
    'gdef',
    'edef',
    'xdef',
    'let',
    'futurelet',
    'newcommand',
    'renewcommand',
    'providecommand',
    'global',
  ]) {
    expect(katexOptions(`x + \\${command}\\a`.padEnd(2000)).maxExpand).toBe(20)
  }
  // As TeX reads it: a name ends where its letters do, and `\\` is a command of its own.
  expect(katexOptions('\\defined').maxExpand).toBe(1000)
  expect(katexOptions('a \\\\def b').maxExpand).toBe(1000)
  expect(katexOptions('\\\\\\def\\a{}'.padEnd(2000)).maxExpand).toBe(20)
  expect(katexOptions('\\def1'.padEnd(2000)).maxExpand).toBe(20)
  // The shorter the formula, the more.
  expect(katexOptions('\\def\\a{}').maxExpand).toBe(1000)
  expect(katexOptions('\\def\\a{}'.padEnd(150)).maxExpand).toBe(266)
})

const NORM = String.raw`\newcommand{\norm}[1]{\left\lVert#1\right\rVert} \norm{x} \le \norm{y} + \norm{z} \implies \norm{x}^2 \le \dots \iff a \ne b \cdots`

test('a short honest formula with a command of its own draws', () => {
  expect(katex.renderToString(NORM, { ...katexOptions(NORM), macros: {} })).toContain('class="katex"')
})
