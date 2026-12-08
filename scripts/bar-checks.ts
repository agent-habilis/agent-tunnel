/**
 * The status bar on a narrow screen: at each width it must not overflow, and
 * it drops its parts in a fixed order: the rate, then the path detail. The
 * dot and the state word always stay. The bar never shows the hash.
 *
 * Each width is on one side of a breakpoint in `web/shell.css`, and the bar
 * holds its longest texts, so the check fails if a breakpoint is too low.
 */
import { step, type Page } from './chrome.ts'

type Check = [string, boolean]

const LONGEST = { state: 'disconnected', detail: 'WebRTC direct · 999 ms', rate: '999 KB/s' }

const EXPECTED: [width: number, visible: string[]][] = [
  [1024, ['state', 'detail', 'rate']],
  [440, ['state', 'detail', 'rate']],
  [439, ['state', 'detail']],
  [340, ['state', 'detail']],
  [339, ['state']],
  [320, ['state']],
]

export async function checkBarLayout(page: Page, label: string): Promise<Check[]> {
  const checks: Check[] = []
  for (const [width, visible] of EXPECTED) {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: true })
    const seen = await page.evaluate<{ overflow: boolean; visible: string[] }>(`(() => {
      const bar = document.querySelector('#bar')
      const longest = ${JSON.stringify(LONGEST)}
      bar.querySelector('.state-text').textContent = longest.state
      for (const part of ['detail', 'rate']) bar.querySelector('.' + part).textContent = longest[part]
      const shown = (selector) => {
        const part = bar.querySelector(selector)
        return part !== null && getComputedStyle(part).display !== 'none'
      }
      return {
        overflow: bar.scrollWidth > bar.clientWidth,
        visible: ['state', 'hash', 'detail', 'rate'].filter((part) => shown('.' + part)),
      }
    })()`)
    step(`${label} bar at ${width} px: ${seen.visible.join(', ')}${seen.overflow ? ', OVERFLOW' : ''}`)
    checks.push([
      `the ${label} bar at ${width} px shows ${visible.join(', ')} and fits`,
      !seen.overflow && seen.visible.join() === visible.join(),
    ])
  }
  await page.send('Emulation.clearDeviceMetricsOverride')
  return checks
}
