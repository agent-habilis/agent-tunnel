import { expect, test } from 'bun:test'

import {
  AnswerStore,
  formBody,
  formHeaders,
  interceptPlan,
  Latest,
  nextStep,
  splitAnswerId,
  withAnswerId,
  type FormLike,
} from './index.ts'

const BASE = 'http://localhost:3000/share/_site/Hash123/abcd1234/'
const form = (over: Partial<FormLike> = {}): FormLike => ({
  method: 'post',
  target: '',
  enctype: 'application/x-www-form-urlencoded',
  action: `${BASE}login`,
  ...over,
})

test('a POST form inside the frame is intercepted', () => {
  const plan = interceptPlan(form(), null, BASE)
  expect(plan?.url.pathname).toBe('/share/_site/Hash123/abcd1234/login')
  expect(plan?.enctype).toBe('application/x-www-form-urlencoded')
})

test('a target of _self is intercepted, any other target is not', () => {
  expect(interceptPlan(form({ target: '_self' }), null, BASE)).not.toBeNull()
  for (const target of ['_blank', '_top', '_parent', 'other']) expect(interceptPlan(form({ target }), null, BASE)).toBeNull()
})

test('a GET form and a dialog form are not intercepted', () => {
  expect(interceptPlan(form({ method: 'get' }), null, BASE)).toBeNull()
  expect(interceptPlan(form({ method: 'dialog' }), null, BASE)).toBeNull()
})

test('a form that posts to another origin or to another frame is not intercepted', () => {
  expect(interceptPlan(form({ action: 'https://example.com/login' }), null, BASE)).toBeNull()
  expect(interceptPlan(form({ action: 'http://localhost:3000/share/_site/Hash123/beef0001/login' }), null, BASE)).toBeNull()
})

test('a root-absolute action is moved below the frame, as the service worker does', () => {
  const plan = interceptPlan(form({ action: 'http://localhost:3000/login?next=1' }), null, BASE)
  expect(plan?.url.href).toBe(`${BASE}login?next=1`)
})

test('a submitter overrides the method, the target, the enctype and the action', () => {
  const submitter = { formMethod: '', formTarget: '_blank', formEnctype: '', formAction: `${BASE}login` }
  expect(interceptPlan(form(), submitter, BASE)).toBeNull()
  const other = { formMethod: '', formTarget: '', formEnctype: 'multipart/form-data', formAction: `${BASE}other` }
  const plan = interceptPlan(form(), other, BASE)
  expect(plan?.enctype).toBe('multipart/form-data')
  expect(plan?.url.pathname.endsWith('/other')).toBe(true)
  const get = { formMethod: 'get', formTarget: '', formEnctype: '', formAction: `${BASE}login` }
  expect(interceptPlan(form(), get, BASE)).toBeNull()
})

test('the query of the action stays in the url', () => {
  expect(interceptPlan(form({ action: `${BASE}login?next=%2F` }), null, BASE)?.url.search).toBe('?next=%2F')
})

test('an urlencoded body has the entries, the submitter and unicode', async () => {
  const entries = new FormData()
  entries.append('user', 'ada')
  entries.append('note', 'café & co')
  entries.append('go', 'yes')
  const { contentType, bytes } = await formBody(entries, 'application/x-www-form-urlencoded')
  expect(contentType).toBe('application/x-www-form-urlencoded')
  expect(new TextDecoder().decode(bytes)).toBe('user=ada&note=caf%C3%A9+%26+co&go=yes')
})

test('a file in an urlencoded body is its name', async () => {
  const entries = new FormData()
  entries.append('upload', new File(['data'], 'a.txt'))
  const { bytes } = await formBody(entries, 'application/x-www-form-urlencoded')
  expect(new TextDecoder().decode(bytes)).toBe('upload=a.txt')
})

test('a multipart body has a boundary, the parts and the file bytes', async () => {
  const entries = new FormData()
  entries.append('user', 'ada')
  entries.append('upload', new File(['hello'], 'a.txt', { type: 'text/plain' }))
  const { contentType, bytes } = await formBody(entries, 'multipart/form-data')
  const boundary = /^multipart\/form-data; boundary=(.+)$/.exec(contentType)?.[1]
  expect(boundary).toBeTruthy()
  const text = new TextDecoder().decode(bytes)
  expect(text).toContain(`--${boundary}`)
  expect(text).toContain('name="user"\r\n\r\nada')
  expect(text).toContain('name="upload"; filename="a.txt"')
  expect(text).toContain('hello')
})

test('a text/plain body is name=value lines', async () => {
  const entries = new FormData()
  entries.append('a', '1')
  entries.append('b', '2')
  const { contentType, bytes } = await formBody(entries, 'text/plain')
  expect(contentType).toBe('text/plain')
  expect(new TextDecoder().decode(bytes)).toBe('a=1\r\nb=2\r\n')
})

test('301, 302 and 303 go on as a GET, 307 and 308 repeat the POST, the rest is shown', () => {
  for (const status of [301, 302, 303]) expect(nextStep(status, '/welcome')).toBe('get')
  for (const status of [307, 308]) expect(nextStep(status, '/welcome')).toBe('repeat')
  for (const status of [200, 201, 400, 404, 500]) expect(nextStep(status, null)).toBe('show')
  expect(nextStep(303, null)).toBe('show')
})

test('the answer id goes in the query and comes out again', () => {
  expect(withAnswerId('/login', 'ab12')).toBe('/login?__post=ab12')
  expect(withAnswerId('/login?next=1', 'ab12')).toBe('/login?next=1&__post=ab12')
  expect(splitAnswerId('/login?__post=ab12')).toEqual({ path: '/login', id: 'ab12' })
  expect(splitAnswerId('/login?next=1&__post=ab12')).toEqual({ path: '/login?next=1', id: 'ab12' })
  expect(splitAnswerId('/login?next=1')).toEqual({ path: '/login?next=1', id: null })
  expect(splitAnswerId('/login')).toEqual({ path: '/login', id: null })
})

const answer = () => {
  const state = { cancelled: 0 }
  return { state, cancel: () => void state.cancelled++ }
}

test('an answer comes out once, for its frame and its id only', () => {
  const store = new AnswerStore<ReturnType<typeof answer>>(30_000)
  const a = answer()
  const id = store.put('frameA', a)
  expect(id).toMatch(/^[0-9a-f]{32}$/)
  expect(store.take('frameB', id)).toBeNull()
  expect(store.take('frameA', 'nope')).toBeNull()
  expect(store.take('frameA', id)).toBe(a)
  expect(store.take('frameA', id)).toBeNull()
  expect(a.state.cancelled).toBe(0)
})

test('the ids are random', () => {
  const store = new AnswerStore<ReturnType<typeof answer>>(30_000)
  const ids = new Set(Array.from({ length: 50 }, (_, n) => store.put(`frame${n}`, answer())))
  expect(ids.size).toBe(50)
})

test('a new answer for a frame cancels the older one', () => {
  const store = new AnswerStore<ReturnType<typeof answer>>(30_000)
  const first = answer()
  const firstId = store.put('frameA', first)
  const second = answer()
  const secondId = store.put('frameA', second)
  expect(first.state.cancelled).toBe(1)
  expect(store.take('frameA', firstId)).toBeNull()
  expect(store.take('frameA', secondId)).toBe(second)
})

test('an answer that nobody takes is cancelled after its time', async () => {
  const store = new AnswerStore<ReturnType<typeof answer>>(20)
  const a = answer()
  const id = store.put('frameA', a)
  await Bun.sleep(80)
  expect(a.state.cancelled).toBe(1)
  expect(store.take('frameA', id)).toBeNull()
})

test('an answer that was taken is not cancelled by its timer', async () => {
  const store = new AnswerStore<ReturnType<typeof answer>>(20)
  const a = answer()
  const id = store.put('frameA', a)
  expect(store.take('frameA', id)).toBe(a)
  await Bun.sleep(80)
  expect(a.state.cancelled).toBe(0)
})

const chrome = {
  origin: 'http://localhost:3000',
  referer: 'http://localhost:3000/share/_site/Hash123/abcd1234/',
  userAgent: 'Mozilla/5.0 Chrome/159',
  hints: {
    brands: [
      { brand: 'Google Chrome', version: '159' },
      { brand: 'Not/A)Brand', version: '8' },
    ],
    mobile: false,
    platform: 'macOS',
  },
}

test('the form headers are those of a browser form post, with the Chrome client hints', () => {
  const headers = new Map(formHeaders('application/x-www-form-urlencoded', chrome))
  expect(headers.get('content-type')).toBe('application/x-www-form-urlencoded')
  expect(headers.get('origin')).toBe('http://localhost:3000')
  expect(headers.get('referer')).toBe('http://localhost:3000/share/_site/Hash123/abcd1234/')
  expect(headers.get('user-agent')).toBe('Mozilla/5.0 Chrome/159')
  expect(headers.get('upgrade-insecure-requests')).toBe('1')
  expect(headers.get('accept')).toContain('text/html')
  expect(headers.get('sec-ch-ua')).toBe('"Google Chrome";v="159", "Not/A)Brand";v="8"')
  expect(headers.get('sec-ch-ua-mobile')).toBe('?0')
  expect(headers.get('sec-ch-ua-platform')).toBe('"macOS"')
})

test('a browser without client hints sends none, and a mobile one says ?1', () => {
  const none = new Map(formHeaders('text/plain', { ...chrome, hints: null }))
  expect([...none.keys()].some((name) => name.startsWith('sec-ch-'))).toBe(false)
  expect(none.get('accept')).toBe('text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8')
  const mobile = new Map(formHeaders('text/plain', { ...chrome, hints: { ...chrome.hints, mobile: true } }))
  expect(mobile.get('sec-ch-ua-mobile')).toBe('?1')
})

test('2 reconnects leave 1 active form watcher', () => {
  const latest = new Latest()
  let active = 0
  const watch = () => {
    active++
    latest.set(() => active--)
  }
  watch()
  watch()
  watch()
  expect(active).toBe(1)
  latest.clear()
  expect(active).toBe(0)
  latest.clear()
  expect(active).toBe(0)
})
