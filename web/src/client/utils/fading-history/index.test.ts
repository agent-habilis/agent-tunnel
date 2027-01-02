import { expect, test } from 'bun:test'
import { NavigationAction, type History, type NavigationListener } from 'visage-router'

import { fadingHistory } from './index.ts'

/** A history in the hand of the test, and what its router hears: the address, and if a fade ran it. */
function setup() {
  let emit: NavigationListener = () => {}
  let fading = false
  const entry = { current: '/docs', key: 'a' }
  const inner = {
    get current() {
      return entry.current
    },
    get key() {
      return entry.key
    },
    subscribe(fn: NavigationListener) {
      emit = fn
      return () => {}
    },
  } as History
  const loaded: string[] = []
  const history = fadingHistory(
    inner,
    async (path) => loaded.push(path),
    async (run, fade) => {
      fading = fade
      run()
      fading = false
    },
  )
  const heard: string[] = []
  const stop = history.subscribe((to) => heard.push(`${to} ${history.key}${fading ? ' fades' : ''}`))
  const move = (to: string, key: string, action: NavigationAction, swiped = false) => {
    entry.current = to
    entry.key = key
    const event = new Event('popstate')
    Object.defineProperty(event, 'hasUAVisualTransition', { value: swiped })
    if (action === NavigationAction.pop) dispatchEvent(event)
    emit(to, action)
  }
  return { history, heard, loaded, move, stop }
}

test('Back to another page fades, and until then the entry is the one on screen', async () => {
  const { history, heard, loaded, move, stop } = setup()
  move('/docs/pipe?x#y', 'b', NavigationAction.pop)
  expect(history.key).toBe('a')
  expect(heard).toEqual([])
  await Bun.sleep(0)
  expect(heard).toEqual(['/docs/pipe?x#y b fades'])
  expect(loaded).toEqual(['/docs/pipe'])
  stop()
})

test('no fade for a section of the page, for a link, and for a move that the browser showed', () => {
  const { heard, move, stop } = setup()
  move('/docs#links', 'b', NavigationAction.pop)
  move('/app', 'c', NavigationAction.push)
  move('/docs', 'a', NavigationAction.pop, true)
  expect(heard).toEqual(['/docs#links b', '/app c', '/docs a'])
  stop()
})

test('of 2 quick moves only the last is made', async () => {
  const { heard, move, stop } = setup()
  move('/docs/pipe', 'b', NavigationAction.pop)
  move('/', 'c', NavigationAction.pop)
  await Bun.sleep(0)
  expect(heard).toEqual(['/ c fades'])
  stop()
})
