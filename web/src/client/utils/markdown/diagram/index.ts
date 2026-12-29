/** What a diagram of a file may be, and the steps around drawing 1 that need no Mermaid. */

/**
 * Mermaid draws on the page's own thread, in place the one that holds the
 * tunnel, and nothing stops it once it started: so its input is bounded.
 */
export const SOURCE_MAX = 10_000
export const EDGES_MAX = 300
export const DIAGRAMS_MAX = 30

/** A custom property's colour in the syntax with commas: Mermaid's colour code knows no other. */
export function commaColor(value: string): string {
  const [, channels, alpha] = /^rgba?\(\s*(\d+\s+\d+\s+\d+)\s*(?:\/\s*([\d.]+)\s*)?\)$/.exec(value.trim()) ?? []
  if (!channels) return value.trim()
  const rgb = channels.split(/\s+/).join(', ')
  return alpha === undefined ? `rgb(${rgb})` : `rgba(${rgb}, ${alpha})`
}

/**
 * Mermaid's SVG as a file of its own, for an `<img>`: well-formed XML, and a
 * size of its own, which `viewBox` gives, in place of `width="100%"`.
 * `null` if it is no drawing.
 */
export function standalone(
  markup: string,
  view: Window & typeof globalThis,
): { svg: string; width: number; height: number } | null {
  // Parsed as HTML, which is what Mermaid serialized, and written as XML.
  const svg = new view.DOMParser().parseFromString(markup, 'text/html').querySelector('svg')
  const [, , width, height] = (svg?.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number)
  if (!svg || !width || !height || !(width > 0) || !(height > 0)) return null
  svg.setAttribute('width', String(width))
  svg.setAttribute('height', String(height))
  svg.style.removeProperty('max-width')
  return { svg: new view.XMLSerializer().serializeToString(svg), width, height }
}

/**
 * Layouts with no limit of Mermaid's own, and how many statements each takes
 * in well under a second: a Venn diagram of 150 sets takes 20 s, 200
 * swimlanes 13 s. `swimlane` anywhere, as a flowchart may ask for that layout.
 */
export const SLOW = [
  { kind: /^[ \t]*venn/im, max: 40 },
  { kind: /swimlane/i, max: 100 },
]

export function tooSlow(source: string): boolean {
  const statements = source.split(/[\n;]/).filter((line) => line.trim() !== '').length
  return SLOW.some(({ kind, max }) => statements > max && kind.test(source))
}

export const ZOOM_MAX = 8

/** The longest SVG Mermaid may write. */
export const SVG_MAX = 1024 * 1024
/** The tallest drawing shown, in CSS pixels, at the width it fits to. */
export const HEIGHT_MAX = 20_000

/**
 * A press of − from `zoom`: from a pinched zoom it lands on the fitted size, not
 * beside it. A pinch has no such step: its many small ones would never leave 1.
 */
export function stepOut(zoom: number): number {
  const next = zoom / 1.5
  return next < 1.05 ? 1 : next
}

/** A zoom between the fitted size and the largest; `1` when a step back lands next to it. */
export function clampZoom(zoom: number): number {
  const clamped = Math.min(ZOOM_MAX, Math.max(1, zoom))
  return clamped < 1.001 ? 1 : clamped
}
