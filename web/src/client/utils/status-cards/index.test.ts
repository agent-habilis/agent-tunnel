import { expect, test } from 'bun:test'

import type { BarModel } from '../bar/index.ts'
import { emptyTransfer, sampled } from '../transfer/index.ts'
import { barHeights, cardTexts, fillStatusCards } from './index.ts'

const connected: BarModel = {
  state: 'connected',
  detail: 'WebRTC',
  ping: '3 ms',
  name: 'quiet-otter',
  bytesPerSecond: 2048,
  live: false,
}

test('the words of the cards, for a connected viewer', () => {
  const transfer = [4000, 0, 0, 0].reduce(sampled, emptyTransfer())
  expect(cardTexts(connected, transfer)).toEqual({
    label: 'connected',
    name: 'quiet-otter',
    path: 'WebRTC',
    ping: '3 ms',
    rate: '002 KB/s',
    peak: '001 KB/s',
    received: '4.0 KB',
    mode: 'snapshot',
    'rate-digits': '002',
    'rate-unit': 'KB/s',
  })
})

test('what is not known yet is a dash; a lost tunnel says that it tries again', () => {
  const lost: BarModel = { state: 'disconnected', trying: true, detail: 'reconnecting…', bytesPerSecond: 0 }
  const texts = cardTexts(lost, emptyTransfer())
  expect([texts.label, texts.name, texts.ping, texts.mode]).toEqual(['reconnecting', '—', '—', '—'])
})

test('the bars are as high as their share of the highest; none at all when nothing came', () => {
  expect(new Set(barHeights(emptyTransfer()))).toEqual(new Set(['0%']))
  const transfer = [4000, 0, 0, 0, 2000, 0, 0, 0].reduce(sampled, emptyTransfer())
  expect(barHeights(transfer).slice(-2)).toEqual(['100%', '50%'])
})

test('a page from a provider of before the split gets the whole rate in its 1-text figure', () => {
  // That page's figure is 1 text, with no digits or unit part.
  const figure = { textContent: '0 B/s', dataset: {} }
  const cards = { querySelector: (selector: string) => (selector === '[data-s="figure"]' ? figure : null) }
  const page = { querySelector: () => cards } as unknown as Document
  expect(fillStatusCards(page, connected, emptyTransfer())).toBe(true)
  expect(figure.textContent).toBe('002 KB/s')
})
