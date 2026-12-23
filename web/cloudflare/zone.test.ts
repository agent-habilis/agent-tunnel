import { expect, test } from 'bun:test'

import { differs, PHASES, SHELL_PATHS, type Rule } from './zone.ts'
import { shellRoute, siteRequest } from '../src/client/utils/route/index.ts'

test('the rewrite names the shell prefix and the frame prefix of route.ts', () => {
  const hash = 'Ag2fmCKy-doZ_M'
  // `/share/*/*` is a shell path; `/share/_site/` is a frame.
  expect(shellRoute(`/share/${hash}/docs/`)).not.toBeNull()
  expect(siteRequest(new URL(`http://x/share/_site/${hash}/1f2e3d4c/`))).not.toBeNull()
  expect(SHELL_PATHS).toContain('"/share/*/*"')
  expect(SHELL_PATHS).toContain('"/share/_site/"')
})

test('the frame navigations skip the cache after the rule that caches the app', () => {
  const refs = PHASES['http_request_cache_settings']!.map((rule) => rule.ref)
  // Later cache rules override earlier ones: the exception goes last.
  expect(refs).toEqual(['cache-the-app', 'frame-navigations'])
})

test('a live rule with ids and another key order is the same rule', () => {
  const wanted = PHASES['http_request_transform']!
  const live = wanted.map((rule) => ({
    id: 'x',
    version: '1',
    last_updated: 'now',
    action_parameters: rule.action_parameters,
    enabled: true as const,
    action: rule.action,
    expression: rule.expression,
    description: rule.description,
    ref: rule.ref,
  }))
  expect(differs(wanted, live)).toBe(false)
  expect(differs(wanted, [])).toBe(true)
  const changed: Rule = { ...wanted[0]!, expression: '(true)' }
  expect(differs(wanted, [changed])).toBe(true)
})
