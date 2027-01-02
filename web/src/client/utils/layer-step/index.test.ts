import { expect, test } from 'bun:test'

import { isLayerStep, leaveStep, makeStep } from './index.ts'

/**
 * A history whose steps of a frame have the state of the page's last one, and
 * tell the page nothing. `stale`: as Safari, which after a step of a frame
 * leaves `history.state` as it was when the page is back. `api`: with the
 * Navigation API.
 */
function setup({ stale = false, api = false } = {}) {
  type Step = { state: unknown; frame: boolean; key: string }
  const steps: Step[] = [
    { state: { key: 'site' }, frame: false, key: 'site' },
    { state: { key: 'app' }, frame: false, key: 'app' },
  ]
  let at = 1
  let shown: unknown = steps[at]!.state
  let framed = false
  const goTo = (to: number) => {
    const told = steps.slice(to + 1, at + 1).some((step) => !step.frame)
    at = to
    if (!(stale && framed)) shown = steps[at]!.state
    const { state } = steps[at]!
    if (told) setTimeout(() => view.dispatchEvent(Object.assign(new Event('popstate'), { state })))
  }
  const view = Object.assign(new EventTarget(), {
    history: {
      get state() {
        return shown
      },
      pushState(state: unknown) {
        steps.splice(++at, Infinity, { state, frame: false, key: 'layer' })
        shown = state
      },
      replaceState(state: unknown) {
        steps[at]!.state = shown = state
      },
      back: () => goTo(at - 1),
    },
    ...(api && {
      navigation: {
        get currentEntry() {
          return { key: steps[at]!.key }
        },
        traverseTo(key: string) {
          goTo(steps.findIndex((step) => step.key === key))
          return { finished: Promise.resolve() }
        },
      },
    }),
  })
  const openInFrame = () => {
    framed = true
    steps.splice(++at, Infinity, { state: steps[at - 1]!.state, frame: true, key: 'layer' })
  }
  return { view: view as unknown as Window, openInFrame, place: () => steps[at]!.key }
}

test('the layer keeps the state of the page below', () => {
  const { view } = setup()
  expect(isLayerStep(view.history.state)).toBe(false)
  makeStep(view)
  expect(isLayerStep(view.history.state)).toBe(true)
  expect(view.history.state).toMatchObject({ key: 'app' })
})

for (const how of [{}, { stale: true }, { api: true }, { api: true, stale: true }]) {
  test(`to leave goes back over the steps of the frame too, and no further: ${JSON.stringify(how)}`, async () => {
    const { view, openInFrame, place } = setup(how)
    makeStep(view)
    openInFrame()
    openInFrame()
    await leaveStep(view)
    expect(place()).toBe('app')
    expect(view.history.state).toEqual({ key: 'app' })
  })
}

test('to leave with no layer does nothing', async () => {
  const { view, place } = setup()
  await leaveStep(view)
  expect(place()).toBe('app')
})
