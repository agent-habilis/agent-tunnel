import { expect, test } from 'bun:test'

import { Window } from 'happy-dom'

import { findTarget, isRaw, targetIds } from './index.ts'

test('the raw view has a fragment of its own', () => {
  expect(isRaw('#~raw')).toBe(true)
  expect(isRaw('#raw')).toBe(false)
  expect(targetIds('#~raw')).toEqual([])
})

test('a fragment names a prefixed id', () => {
  expect(targetIds('#opening-hours')).toEqual(['user-content-opening-hours'])
  expect(targetIds('#user-content-fn-1')).toEqual(['user-content-user-content-fn-1', 'user-content-fn-1'])
  expect(targetIds('#caf%C3%A9')).toEqual(['user-content-café'])
  expect(targetIds('#100%')).toEqual(['user-content-100%'])
  expect(targetIds('')).toEqual([])
})

test('a fragment finds an id, or else a named anchor as old files have them', () => {
  const doc = new Window().document
  doc.body.innerHTML = '<a name="user-content-install"></a><h2 id="user-content-use">Use</h2><a name="user-content-a&quot;b"></a>'
  const found = (hash: string) => findTarget(doc as unknown as Document, hash)?.outerHTML
  expect(found('#install')).toBe('<a name="user-content-install"></a>')
  expect(found('#use')).toBe('<h2 id="user-content-use">Use</h2>')
  expect(found('#a%22b')).toContain('name=')
  expect(found('#none')).toBe(undefined)
})
