/**
 * What the Markdown view renders. Each has an example in the sample site
 * (fixtures/site/markdown/), which the test beside this holds it to.
 */
export const FEATURES = [
  'table-alignment',
  'task-list',
  'strikethrough',
  'autolink',
  'nested-lists-and-quotes',
  'hard-break',
  'footnote',
  'alert-note',
  'alert-tip',
  'alert-important',
  'alert-warning',
  'alert-caution',
  'details-closed',
  'details-open',
  'kbd-sub-sup-ins',
  'br-and-comment',
  'align',
  'picture',
  'image-size',
  'color-mode-image',
  'heading-id',
  'fragment-link',
  'relative-link',
  'relative-image',
  'root-link',
  'outside-link',
  'emoji',
  'front-matter',
  'code-highlight',
  'unsupported-block',
  'long-file',
  'sanitized',
] as const

export type Feature = (typeof FEATURES)[number]
