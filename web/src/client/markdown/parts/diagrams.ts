/** Mermaid, loaded for a file that has a diagram, with the settings no file can change. */
import mermaid from 'mermaid'
import { EDGES_MAX, SOURCE_MAX, SVG_MAX } from '../../utils/markdown/diagram/index.ts'

/** The custom properties of system.css a drawing takes its colours from. */
export const COLOR_NAMES = [
  'bg',
  'bg2',
  'bg3',
  'label',
  'gray',
  'gray2',
  'gray3',
  'blue',
  'orange',
  'green',
  'purple',
  'teal',
  'pink',
  'indigo',
  'brown',
] as const

export type Colors = Record<(typeof COLOR_NAMES)[number], string>

/** 1 theme variable for each tint: `name0`, `name1`… */
function series(name: string, colors: string[], first = 0): Record<string, string> {
  return Object.fromEntries(colors.map((color, i) => [`${name}${i + first}`, color]))
}

/**
 * Mermaid is configured once: the first diagram's colours, font and width hold
 * for the page, and a later file is drawn with them.
 */
let configured = false

function configure(colors: Colors, font: string, width: number): void {
  // What tells slices, branches and sections apart. White text reads on each.
  const { blue, purple, teal, brown, indigo, green, pink, orange } = colors
  const tints = [blue, purple, brown, indigo, teal, pink, green, orange]
  const texts = tints.map(() => colors.label)
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    // Its dates run into each other in a narrow drawing: wide, and scaled to fit.
    gantt: { useWidth: Math.max(width, 900) },
    maxTextSize: SOURCE_MAX,
    maxEdges: EDGES_MAX,
    limits: { maxOutputLength: SVG_MAX },
    suppressErrorRendering: true,
    // Our colours alone.
    theme: 'base',
    look: 'classic',
    fontFamily: font,
    themeVariables: {
      darkMode: true,
      fontFamily: font,
      background: colors.bg,
      primaryColor: colors.bg3,
      primaryTextColor: colors.label,
      primaryBorderColor: colors.gray2,
      secondaryColor: colors.bg2,
      tertiaryColor: colors.bg2,
      lineColor: colors.gray,
      textColor: colors.label,
      mainBkg: colors.bg3,
      nodeBorder: colors.gray2,
      clusterBkg: colors.bg2,
      clusterBorder: colors.gray3,
      edgeLabelBackground: colors.bg2,
      ...series('pie', tints, 1),
      pieSectionTextColor: colors.label,
      pieStrokeColor: colors.bg,
      pieOpacity: '0.7',
      ...series('git', tints),
      ...series('gitBranchLabel', texts),
      ...series('cScale', tints),
      ...series('cScaleLabel', texts),
    },
    // What a file's own front matter or directive may not set.
    secure: [
      'secure',
      'securityLevel',
      'startOnLoad',
      'maxTextSize',
      'maxEdges',
      'suppressErrorRendering',
      'dompurifyConfig',
      'theme',
      'themeCSS',
      'themeVariables',
      'fontFamily',
      'altFontFamily',
    ],
  })
}

/** The SVG of `source`, drawn in `container`, which is in this document. Throws for a broken one. */
export async function draw(id: string, source: string, container: HTMLElement, colors: Colors, font: string): Promise<string> {
  if (!configured) {
    configure(colors, font, container.clientWidth)
    configured = true
  }
  try {
    const { svg } = await mermaid.render(id, source, container)
    return svg
  } finally {
    container.replaceChildren()
  }
}
