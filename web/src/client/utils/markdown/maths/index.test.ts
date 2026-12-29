import { expect, test } from 'bun:test'
import katex from 'katex'

import {
  DEFINING_FORMULA_OUTPUT_MAX,
  DEFINING_MAX,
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
  const written = outputBudget()
  const take = (length: number) => written.take(length, false)
  expect([take(FORMULA_OUTPUT_MAX), take(FORMULA_OUTPUT_MAX + 1)]).toEqual(['draw', 'leave'])
  expect(take(OUTPUT_MAX)).toBe('stop')
  expect(take(1)).toBe('stop')
})

test('formulas that define have less of it, and the others keep theirs', () => {
  const written = outputBudget()
  expect(written.take(DEFINING_FORMULA_OUTPUT_MAX + 1, true)).toBe('leave')
  expect(written.full(true)).toBe(false)
  for (let i = 0; i < 6; i++) written.take(DEFINING_FORMULA_OUTPUT_MAX, true)
  expect(written.take(DEFINING_FORMULA_OUTPUT_MAX, true)).toBe('leave')
  expect([written.full(true), written.full(false)]).toEqual([true, false])
  expect(written.take(FORMULA_OUTPUT_MAX, false)).toBe('draw')
})

const x = (n: number) => 'x'.repeat(n)
const draw = (tex: string) => katex.renderToString(tex, { ...katexOptions(tex), macros: {} })
/** `uses` of a parameter, with an argument of `length`, `calls` times over. */
const pasted = (uses: number, length: number, calls: number) =>
  String.raw`\def\a#1{${'#1'.repeat(uses)}}\def\b{\a{${x(length)}}}${String.raw`\b`.repeat(calls)}`

test('formulas that write much are refused, and quickly', () => {
  const shapes = [
    String.raw`\def\a{${x(700)}}\def\b{${String.raw`\a`.repeat(100)}}\b\b\b\b`,
    String.raw`\def\a{${x(450)}}${String.raw`\a`.repeat(250)}`,
    pasted(62, 160, 100),
    pasted(125, 300, 100),
    pasted(190, 500, 30),
    String.raw`\def\d#1{\d{#1#1}}\d{x}`,
    String.raw`\def\d#1{\d{#1${'y'.repeat(20)}}#1}\d{x}`,
  ]
  for (const tex of shapes) {
    expect(tex.length).toBeLessThanOrEqual(DEFINING_MAX)
    const started = performance.now()
    // None allowed, too many expansions, or the stack's end.
    expect(() => draw(tex)).toThrow(/1000 characters|expansions|call stack/)
    expect(performance.now() - started).toBeLessThan(2000)
  }
})

test('the allowance of a formula that defines', () => {
  const expand = (tex: string) => katexOptions(tex).maxExpand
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
    expect(expand(`x + \\${command}\\a`.padEnd(1000))).toBe(40)
  }
  // As TeX reads it: a name ends where its letters do, and `\\` is a command of its own.
  expect(expand('\\defined')).toBe(1000)
  expect(expand('a \\\\def b')).toBe(1000)
  expect(expand('\\\\\\def\\a{}'.padEnd(1000))).toBe(40)
  expect(expand('\\def1'.padEnd(1000))).toBe(40)
  // The shorter the formula, and the fewer its uses of a parameter, the more.
  expect(expand('\\def\\a{}')).toBe(1000)
  expect(expand('\\def\\a{}'.padEnd(150))).toBe(266)
  expect(expand('\\def\\a#1{#1#1##1}'.padEnd(100))).toBe(100)
  expect(expand('\\def\\a#1{#%\n1#1}'.padEnd(100))).toBe(133)
  expect(expand('\\def\\a{\\#\\#\\#}'.padEnd(100))).toBe(400)
  // `\newcommand` declares with `[1]`: each `#` is a use. So is the `#` after `\\def`.
  expect(expand('\\newcommand{\\a}[1]{#1#1}'.padEnd(100))).toBe(200)
  expect(expand('\\def\\a{}\\\\def\\a#1#1'.padEnd(100))).toBe(200)
})

test('past its length a formula that defines is refused, and another is not', () => {
  expect(() => katexOptions('\\def\\a{}'.padEnd(1001))).toThrow('1000 characters')
  expect(katexOptions('x'.padEnd(2000)).maxExpand).toBe(1000)
})

test('1 expansion that would write too much is none', () => {
  const body = `${'#1'.repeat(108)}}\\a{${String.raw`\frac12`.repeat(108)}}`
  for (const tex of [`\\def\\a#1{${body}`, `\\newcommand{\\a}[1]{${body}`]) {
    expect(tex.length).toBeLessThanOrEqual(DEFINING_MAX)
    expect(() => katexOptions(tex)).toThrow('1000 characters')
  }
})

const NORM = String.raw`\newcommand{\norm}[1]{\left\lVert#1\right\rVert} \norm{x} \le \norm{y} + \norm{z} \implies \norm{x}^2 \le \dots \iff a \ne b \cdots`

test('short honest formulas with commands of their own draw', () => {
  const formulas = [
    NORM,
    String.raw`\newcommand{\pd}[2]{\frac{\partial #1}{\partial #2}} \pd{f}{x} + \pd{f}{y} + \pd{g}{z} = 0`,
    String.raw`\def\v#1{\mathbf{#1}} \v{a} \cdot \v{b} = \lvert\v{a}\rvert \lvert\v{b}\rvert \cos\theta`,
    String.raw`\renewcommand{\R}{\mathbb{R}} f \colon \R^n \times \R^m \to \R`,
  ]
  for (const tex of formulas) expect(draw(tex)).toContain('class="katex"')
})
