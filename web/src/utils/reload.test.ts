import { expect, test } from 'bun:test'

import { bustCache, reloadPlan } from './reload.ts'

test('only CSS swaps the styles in place', () => {
  expect(reloadPlan(['/css/site.css'])).toBe('styles')
  expect(reloadPlan(['/a.CSS', '/b/c.css'])).toBe('styles')
})

test('any other change, or an unknown one, reloads the page', () => {
  expect(reloadPlan(['/index.html'])).toBe('page')
  expect(reloadPlan(['/css/site.css', '/app.js'])).toBe('page')
  expect(reloadPlan(['/css'])).toBe('page')
  expect(reloadPlan([])).toBe('page')
})

test('a busted href keeps its own query and replaces an older stamp', () => {
  const once = bustCache('http://x/share/_site/h/f/site.css?v=2', 1)
  expect(once).toBe('http://x/share/_site/h/f/site.css?v=2&agent-tunnel-reload=1')
  expect(bustCache(once, 2)).toBe('http://x/share/_site/h/f/site.css?v=2&agent-tunnel-reload=2')
})
