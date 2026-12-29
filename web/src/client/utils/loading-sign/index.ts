/** When a wait is long enough to say so. */
export const SIGN_MS = 300

/** A small ring at the top, for a file that takes long: what is on screen stays under it. */
export function loadingSign(doc: Document): HTMLElement {
  const sign = doc.createElement('span')
  sign.setAttribute('role', 'progressbar')
  sign.setAttribute('aria-label', 'Loading')
  // As properties: a page's `style-src` may refuse a `style` attribute.
  sign.style.cssText =
    'position:fixed;top:max(16px, env(safe-area-inset-top));left:calc(50% - 12px);z-index:2147483647;width:24px;height:24px;box-sizing:border-box;border-radius:50%;border:3px solid rgb(120 120 128 / 0.5);border-top-color:#fff;pointer-events:none'
  sign.animate?.([{ transform: 'rotate(0)' }, { transform: 'rotate(360deg)' }], { duration: 800, iterations: Infinity })
  return sign
}
