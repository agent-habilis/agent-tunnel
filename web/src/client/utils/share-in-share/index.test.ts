import { beforeEach, expect, test } from 'bun:test'
import { Window as Page } from 'happy-dom'

import { openShares, showShareLink } from './index.ts'

const INNER = `A${'b'.repeat(51)}`
const LINK = `/share/${INNER}/`

let opened: [string, boolean][]
let view: Window & typeof globalThis
let document: Document
beforeEach(() => {
  view = new Page({ url: 'http://x/share/_site/Kq3zXv9a/1f2e3d4c/' }) as unknown as Window & typeof globalThis
  document = view.document
  opened = []
  document.body.innerHTML = `<a id="share" href="${LINK}"><b>a share</b></a><a id="page" href="/share/photos/">photos</a>`
})

/** A click at `selector`. `real`: of the person, which only the browser can make. */
function click(selector: string, real: boolean, init: MouseEventInit = {}): MouseEvent {
  const event = new view.MouseEvent('click', { bubbles: true, cancelable: true, composed: true, ...init })
  Object.defineProperty(event, 'isTrusted', { value: real })
  const stop = new AbortController()
  openShares(view, (path, ownTab) => opened.push([path, ownTab]), stop.signal)
  document.querySelector(selector)!.dispatchEvent(event)
  stop.abort()
  return event
}

test('a click of the person on the link of another share opens it', () => {
  expect(click('#share b', true).defaultPrevented).toBe(true)
  expect(opened).toEqual([[LINK, false]])
})

test('a click for a new tab opens it there', () => {
  click('#share', true, { metaKey: true })
  click('#share', true, { ctrlKey: true })
  document.querySelector<HTMLAnchorElement>('#share')!.target = '_blank'
  click('#share', true)
  expect(opened).toEqual([
    [LINK, true],
    [LINK, true],
    [LINK, true],
  ])
})

test('a click that a script makes opens nothing', () => {
  expect(click('#share', false).defaultPrevented).toBe(false)
  expect(opened).toEqual([])
})

test('a page of the shared site opens as ever', () => {
  expect(click('#page', true).defaultPrevented).toBe(false)
  expect(opened).toEqual([])
})

test('a share in a share shows its link, and for a wrong address says so', () => {
  const frame = '/share/_site/Kq3zXv9a/1f2e3d4c'
  showShareLink(document, new URL(`http://x${frame}${LINK}a.md#b`))
  const link = document.querySelector('a')!
  expect([link.textContent, link.getAttribute('href')]).toEqual(['Open this share', `${LINK}a.md#b`])
  showShareLink(document, new URL(`http://x${frame}/share/photos/`))
  expect(document.querySelector('a')).toBeNull()
  expect(document.body.textContent).toBe('This address is of no share.')
})
