import { expect, test } from 'bun:test'

import { agentLabel } from './index.ts'

const MAC_SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15'
const MAC_CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1'
const ANDROID =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'
const WINDOWS_EDGE =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0'
const LINUX_FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0'

test('the browser and the system', () => {
  expect(agentLabel(MAC_SAFARI, 0)).toBe('Safari · macOS')
  expect(agentLabel(MAC_CHROME, 0)).toBe('Chrome · macOS')
  expect(agentLabel(IPHONE, 5)).toBe('Safari · iPhone')
  expect(agentLabel(ANDROID, 5)).toBe('Chrome · Android')
  expect(agentLabel(WINDOWS_EDGE, 0)).toBe('Edge · Windows')
  expect(agentLabel(LINUX_FIREFOX, 0)).toBe('Firefox · Linux')
})

test('an iPad says Macintosh, and touch tells it apart', () => {
  expect(agentLabel(MAC_SAFARI, 5)).toBe('Safari · iPad')
})
