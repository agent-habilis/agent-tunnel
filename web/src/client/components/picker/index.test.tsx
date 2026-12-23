import { expect, test } from 'bun:test'
import { renderToString } from 'visage-dom/server'

import { ready } from '../../state.ts'
import { App } from '../../app.tsx'
import { HOME_PATH } from '../../utils/route/index.ts'

const SHARE_BUTTONS = ['share-folder', 'share-file']

/** The `<button>` tag of `id` in `html`, or `null`. */
function button(html: string, id: string): string | null {
  return html.match(new RegExp(`<button[^>]*id="${id}"[^>]*>`))?.[0] ?? null
}

test('the server-rendered home page has its share buttons disabled until the page script ran', () => {
  ready.value = false
  const html = renderToString(<App path={HOME_PATH} />)
  for (const id of SHARE_BUTTONS) {
    const tag = button(html, id)
    expect(tag, `${id} is in the HTML of the server`).not.toBeNull()
    expect(tag, `${id} answers no click before the script binds it`).toContain('disabled')
  }
})

test('the home page has its share buttons enabled once the page script took over', () => {
  ready.value = true
  const html = renderToString(<App path={HOME_PATH} />)
  ready.value = false
  for (const id of SHARE_BUTTONS) {
    expect(button(html, id), `${id} is enabled after hydration`).not.toContain('disabled')
  }
})
