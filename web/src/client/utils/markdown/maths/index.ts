/** What a file's formulas may cost the page's thread, and how KaTeX is bounded. */
export const FORMULAS_MAX = 1000
export const FORMULA_MAX = 2000
export const MATHS_MAX = 50_000

export const KATEX_OPTIONS = {
  // No `\href`, `\includegraphics` or HTML of the file's own.
  trust: false,
  /** Macros that call macros end here. */
  maxExpand: 1000,
  /** The largest size a formula may ask for, in em. */
  maxSize: 50,
  strict: 'ignore',
  throwOnError: true,
} as const

/** What makes a command of the file's own. */
const DEFINES = new Set('def gdef edef xdef let futurelet newcommand renewcommand providecommand global'.split(' '))
/** A command as TeX reads it: its letters, or the 1 character after the `\`. */
const COMMAND = /\\([a-zA-Z@]+|[^])/g
/*
 * A formula with commands of its own writes what its author likes: a macro
 * pastes its argument at every `#1`. It gets fewer expansions the longer it is
 * and the more often it uses one, and past a length none.
 */
export const DEFINING_MAX = 1000
const DEFINING_BUDGET = 40_000
const DEFINING_EXPAND_MIN = 2

/** `KATEX_OPTIONS` for `tex`; throws for a formula that defines and is too long. */
export function katexOptions(tex: string) {
  const defines = [...tex.matchAll(COMMAND)].some(([, name]) => DEFINES.has(name!))
  if (!defines) return KATEX_OPTIONS
  if (tex.length > DEFINING_MAX) throw new Error(`A formula with a command of its own may be ${DEFINING_MAX} characters.`)
  // Every `#` but `\#`: a comment may stand between it and its number. 1 of them declares.
  const uses = tex.replace(COMMAND, '').split('#').length - 1
  const expand = Math.floor(DEFINING_BUDGET / (tex.length * Math.max(1, uses - 1)))
  return { ...KATEX_OPTIONS, maxExpand: Math.min(KATEX_OPTIONS.maxExpand, Math.max(DEFINING_EXPAND_MIN, expand)) }
}

/** Which of the formulas, in the order of the file, are within the limits. */
export function withinLimits(lengths: readonly number[]): boolean[] {
  let total = 0
  return lengths.map((length, i) => {
    if (i >= FORMULAS_MAX || length > FORMULA_MAX || total + length > MATHS_MAX) return false
    total += length
    return true
  })
}

export type Face = { family: string; weight: string; style: string; file: string }

/**
 * KaTeX's sheet apart from its fonts: a `@font-face` in a shadow root does
 * nothing, so the fonts are added to the document instead.
 */
export function splitFonts(css: string): { rules: string; faces: Face[] } {
  const faces: Face[] = []
  const rules = css.replace(/@font-face\s*\{([^}]*)\}/g, (_, body: string) => {
    const read = (name: string) => new RegExp(`${name}\\s*:\\s*"?([^;"]+)"?`).exec(body)?.[1]?.trim()
    const family = read('font-family')
    const file = /url\(["']?fonts\/([\w-]+)\.woff2/.exec(body)?.[1]
    if (family && file) faces.push({ family, file, weight: read('font-weight') ?? '400', style: read('font-style') ?? 'normal' })
    return ''
  })
  return { rules, faces }
}

/** How much HTML KaTeX may write: for 1 formula, and for all of a file's. */
export const FORMULA_OUTPUT_MAX = 256 * 1024
export const OUTPUT_MAX = 4 * 1024 * 1024

/**
 * The limits of the source do not bound what macros write. Told the length of
 * each formula's HTML in turn: draw it, leave it, or draw no more. One that is
 * left counts too, so a file of such formulas ends soon.
 */
export function outputBudget(): (length: number) => 'draw' | 'leave' | 'stop' {
  let spent = 0
  return (length) => {
    spent += length
    if (spent > OUTPUT_MAX) return 'stop'
    return length > FORMULA_OUTPUT_MAX ? 'leave' : 'draw'
  }
}
