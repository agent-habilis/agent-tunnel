import { expect, test } from 'bun:test'

import { inShareMessage, OFFLINE, WAITING, WRONG_LINK } from './index.ts'

const LINK = `/share/A${'b'.repeat(51)}/`
const FRAME = '/share/_site/Kq3zXv9a/1f2e3d4c'

test('a share in a share has its link, with the file and the section', () => {
  const { name, button } = inShareMessage(new URL(`http://x${FRAME}${LINK}a.md#b`))
  expect([name, button.label, button.href]).toEqual(['other-share', 'Open this share', `${LINK}a.md#b`])
})

test('an address of no share leads to the app', () => {
  expect(inShareMessage(new URL(`http://x${FRAME}/share/photos/`))).toBe(WRONG_LINK)
  expect(WRONG_LINK.button.href).toBe('/app')
})

test('each icon is in shell.css, and no page has the same one twice', async () => {
  const css = await Bun.file(new URL('../../../static/shell.css', import.meta.url)).text()
  for (const { icon, button } of [WAITING, OFFLINE, WRONG_LINK, inShareMessage(new URL(`http://x${FRAME}${LINK}`))]) {
    expect(icon).not.toBe(button.icon)
    for (const each of [icon, button.icon]) expect(css).toContain(`data-icon='${each}'`)
  }
})
