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
 * and the more often it uses one. Too long, or with none left, it is not drawn.
 */
export const DEFINING_MAX = 1000
const DEFINING_BUDGET = 40_000
/** After `\\def` and its like: the name, then the `#` of a first parameter. */
const DECLARES = /\s*\\(?:[a-zA-Z@]+|[^])\s*#/y
const DEF_FORMS = new Set(['def', 'gdef', 'edef', 'xdef'])

/**
 * How often `tex` may paste an argument: every `#` but `\\#`, as a comment may
 * stand between it and its number. 1 is taken off where a `\\def` surely
 * declares with it (`\\newcommand` declares with `[1]`). In doubt, it counts.
 */
function parameterUses(tex: string, commands: RegExpExecArray[]): number {
  const hashes = tex.replace(COMMAND, '').split('#').length - 1
  const declares =
    !tex.includes('%') &&
    commands.some((command) => {
      if (!DEF_FORMS.has(command[1]!)) return false
      DECLARES.lastIndex = command.index + command[0].length
      return DECLARES.test(tex)
    })
  return declares ? hashes - 1 : hashes
}

/** Whether `tex` has, or changes, a command of its own. */
export function defines(tex: string): boolean {
  return [...tex.matchAll(COMMAND)].some(([, name]) => DEFINES.has(name!))
}

/** `KATEX_OPTIONS` for `tex`; throws for a formula that defines and may not be drawn. */
export function katexOptions(tex: string) {
  if (!defines(tex)) return KATEX_OPTIONS
  const commands = [...tex.matchAll(COMMAND)]
  const expand = Math.floor(DEFINING_BUDGET / (tex.length * Math.max(1, parameterUses(tex, commands))))
  if (tex.length > DEFINING_MAX || expand === 0) {
    throw new Error(`A formula with a command of its own may be ${DEFINING_MAX} characters.`)
  }
  return { ...KATEX_OPTIONS, maxExpand: Math.min(KATEX_OPTIONS.maxExpand, expand) }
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
/** Less for those with commands of their own, which write what their author likes. */
export const DEFINING_OUTPUT_MAX = 512 * 1024
export const DEFINING_FORMULA_OUTPUT_MAX = 128 * 1024

/**
 * The limits of the source do not bound what macros write. Told the length of
 * each formula's HTML in turn: draw it, leave it, or draw no more. One that is
 * left counts too, so a file of such formulas ends soon: `full` says that no
 * other formula that defines will be drawn, and none is to be rendered.
 */
export function outputBudget() {
  let spent = 0
  let own = 0
  return {
    full: (definer: boolean) => definer && own > DEFINING_OUTPUT_MAX,
    take(length: number, definer: boolean): 'draw' | 'leave' | 'stop' {
      spent += length
      if (definer) own += length
      if (spent > OUTPUT_MAX) return 'stop'
      if (definer && own > DEFINING_OUTPUT_MAX) return 'leave'
      return length > (definer ? DEFINING_FORMULA_OUTPUT_MAX : FORMULA_OUTPUT_MAX) ? 'leave' : 'draw'
    },
  }
}
