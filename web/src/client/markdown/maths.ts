/**
 * The formulas of a rendered file, drawn where their source is. KaTeX is
 * quick, so it runs on the page's thread, a few at a time.
 */
import { FORMULA_MAX, outputBudget, withinLimits } from '../utils/markdown/maths/index.ts'

const FORMULA = 'code[class="language-math"], code[class="language-math-inline"], code[class="language-math-display"]'
/** How long to draw before the thread is let go. */
const SLICE_MS = 16

export type Maths = {
  load: () => Promise<typeof import('./parts/maths.ts') | null>
  signal: AbortSignal
  note: (before: Element, text: string) => void
  /** The formulas are in: what was below them has moved. */
  grew: () => void
}

/**
 * KaTeX's HTML as nodes of `doc`. Its sizes are `style` attributes, which a
 * page's `style-src` may refuse: set as properties, they apply.
 */
function nodes(doc: Document, html: string): Node[] {
  const parsed = new doc.defaultView!.DOMParser().parseFromString(html, 'text/html')
  return [...parsed.body.children].map((child) => {
    const styled = [child, ...child.querySelectorAll('[style]')].filter((each) => each.hasAttribute('style'))
    const styles = styled.map((each) => {
      const style = each.getAttribute('style')!
      each.removeAttribute('style')
      return style
    })
    const copy = doc.importNode(child, true)
    // In the parsed document the same elements, now with no `style`, are found by their place.
    const all = [child, ...child.querySelectorAll('*')]
    const copies = [copy, ...copy.querySelectorAll('*')]
    styled.forEach((each, i) => ((copies[all.indexOf(each)] as HTMLElement).style.cssText = styles[i]!))
    return copy
  })
}

export async function drawMaths(rendered: HTMLElement, { load, signal, note, grew }: Maths): Promise<void> {
  const formulas = [...rendered.querySelectorAll<HTMLElement>(FORMULA)]
  if (formulas.length === 0) return
  const doc = rendered.ownerDocument
  const view = doc.defaultView!
  const part = await load()
  if (signal.aborted) return
  if (!part) return note(rendered.firstElementChild!, 'A part of the page did not load. Reload to try again.')
  part.addFonts(view)
  const root = rendered.getRootNode() as ShadowRoot
  const sheet = new view.CSSStyleSheet()
  sheet.replaceSync(part.sheet)
  // Before ours, which has the last word.
  root.adoptedStyleSheets = [sheet, ...root.adoptedStyleSheets]

  const allowed = withinLimits(formulas.map((formula) => formula.textContent!.length))
  let since = performance.now()
  let told = false
  const tell = (before: Element) => {
    if (!told)
      note(before, `Too much maths: what is past the limits shows as source. A formula may be ${FORMULA_MAX} characters.`)
    told = true
  }
  const written = outputBudget()
  for (const [i, formula] of formulas.entries()) {
    if (performance.now() - since > SLICE_MS) {
      await new Promise((resolve) => setTimeout(resolve))
      if (signal.aborted) return
      since = performance.now()
    }
    const block = formula.className === 'language-math'
    // A block is in its box with the button to copy it.
    const whole = block ? (formula.closest('.md-code') ?? formula) : formula
    if (!allowed[i]) {
      tell(whole)
      continue
    }
    const display = block || formula.className === 'language-math-display'
    try {
      const drawn = doc.createElement(block ? 'div' : 'span')
      drawn.className = display ? 'md-math md-math-display' : 'md-math'
      const html = part.render(formula.textContent!, display)
      const verdict = written(html.length)
      if (verdict !== 'draw') {
        tell(whole)
        if (verdict === 'stop') break
        continue
      }
      drawn.append(...nodes(doc, html))
      whole.replaceWith(drawn)
    } catch (error) {
      // As written, and why in its title.
      formula.classList.add('md-math-error')
      formula.title = error instanceof Error ? error.message : String(error)
    }
  }
  grew()
}
