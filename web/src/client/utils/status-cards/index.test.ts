import { expect, test } from 'bun:test'

import type { BarModel } from '../bar/index.ts'
import { emptyTransfer, sampled } from '../transfer/index.ts'
import { barHeights, cardRates, cardTexts, writeRate } from './index.ts'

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
    received: '4.0 KB',
    mode: 'snapshot',
  })
})

test('the rates of the cards: the rate of now, in Rate and in the badge, and the peak of the minute', () => {
  const transfer = [4000, 0, 0, 0].reduce(sampled, emptyTransfer())
  expect(cardRates(connected, transfer)).toEqual({ rate: 2048, peak: 1000, figure: 2048 })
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

/** A stand-in for an element, with only what writeRate reads and writes: the tests run with no DOM. */
class Part {
  className = ''
  readonly classList = { add: (name: string) => void (this.className = `${this.className} ${name}`.trim()) }
  readonly ownerDocument = { createElement: () => new Part() }
  children: (Part | string)[] = []
  private text = ''
  constructor(text = '') {
    this.text = text
  }
  get textContent(): string {
    if (this.children.length === 0) return this.text
    return this.children.map((child) => (typeof child === 'string' ? child : child.textContent)).join('')
  }
  set textContent(text: string) {
    this.children = []
    this.text = text
  }
  querySelector(selector: string): Part | null {
    const found = this.children.find((child) => typeof child !== 'string' && `.${child.className}` === selector)
    return typeof found === 'object' ? found : null
  }
  replaceChildren(...nodes: (Part | string)[]): void {
    this.children = nodes
  }
}

const written = (part: Part, bytesPerSecond: number) => {
  writeRate(part as unknown as HTMLElement, bytesPerSecond)
  return part
}

test('a rate goes in as its digits and its unit, in place of a dash', () => {
  const part = written(new Part('—'), 2048)
  expect([part.textContent, part.className]).toEqual(['002 KB/s', 'rate-figure'])
  expect(part.querySelector('.rate-unit')?.textContent).toBe('KB/s')
})

test('the next rate changes the texts of the same 2 spans', () => {
  const part = written(new Part('—'), 2048)
  const digits = part.querySelector('.rate-digits')
  written(part, 300_000_000)
  expect([part.textContent, part.querySelector('.rate-digits')]).toEqual(['300 MB/s', digits])
})

test('a page from a provider of before the split gets the 2 spans in its 1-text figure', () => {
  expect(written(new Part('0 B/s'), 2048).textContent).toBe('002 KB/s')
})
