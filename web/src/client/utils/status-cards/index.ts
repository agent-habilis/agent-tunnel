/**
 * The 2 cards of the connection on a listing page: Status and Transfer, as
 * the dashboard's Status and Transfer cards show a share. The page (listing,
 * from either provider) holds them with a dash for each figure, as it has no
 * script and no tunnel; the viewer fills them here. They take the place
 * of the floating status on that page.
 */
import { labelOf, toneOf, type BarModel } from '../bar/index.ts'
import { formatBytes, formatRate, modeText, modeWord, rateParts } from '../format/index.ts'
import { peakOf, type Transfer } from '../transfer/index.ts'

/** The words of the cards, by their `data-s` part. */
export function cardTexts(model: BarModel, transfer: Transfer): Record<string, string> {
  return {
    label: labelOf(model),
    name: model.name ?? '—',
    path: model.detail,
    ping: model.ping ?? '—',
    received: formatBytes(transfer.received),
    mode: model.live === undefined ? '—' : modeWord(model.live),
  }
}

/** The rates of the cards, in bytes per second, by their `data-s` part. */
export function cardRates(model: BarModel, transfer: Transfer): Record<string, number> {
  return { rate: model.bytesPerSecond, peak: peakOf(transfer), figure: model.bytesPerSecond }
}

/**
 * Write a rate into `element` as its 2 parts, as components/rate does: the
 * digits hold still and the unit sits at the right (listing.css). A part
 * with no spans yet gets them: a dash, or the 1 text of a page from a
 * provider of before the split. Only a change is written.
 */
export function writeRate(element: HTMLElement, bytesPerSecond: number): void {
  const { digits, unit } = rateParts(bytesPerSecond)
  let digitsPart = element.querySelector<HTMLElement>('.rate-digits')
  let unitPart = element.querySelector<HTMLElement>('.rate-unit')
  if (!digitsPart || !unitPart) {
    digitsPart = element.ownerDocument.createElement('span')
    digitsPart.className = 'rate-digits'
    unitPart = element.ownerDocument.createElement('span')
    unitPart.className = 'rate-unit'
    element.classList.add('rate-figure')
    element.replaceChildren(digitsPart, ' ', unitPart)
  }
  if (digitsPart.textContent !== digits) digitsPart.textContent = digits
  if (unitPart.textContent !== unit) unitPart.textContent = unit
}

/** How high each bar is, in percent of the highest. */
export function barHeights(transfer: Transfer): string[] {
  const top = Math.max(...transfer.bars, 1)
  return transfer.bars.map((value) => `${(value / top) * 100}%`)
}

/** Fill the cards of `doc`. `false`: the page has none. */
export function fillStatusCards(doc: Document, model: BarModel, transfer: Transfer): boolean {
  const cards = doc.querySelector<HTMLElement>('[data-agent-tunnel-status]')
  if (!cards) return false
  const part = (name: string) => cards.querySelector<HTMLElement>(`[data-s="${name}"]`)
  for (const [name, text] of Object.entries(cardTexts(model, transfer))) {
    const element = part(name)
    // Only a change is written: the page is not laid out again for nothing.
    if (element && element.textContent !== text) element.textContent = text
  }
  for (const [name, bytesPerSecond] of Object.entries(cardRates(model, transfer))) {
    const element = part(name)
    if (element) writeRate(element, bytesPerSecond)
  }
  const badge = part('badge')
  if (badge) badge.dataset.tone = toneOf(model)
  // The rate's badge: dim at 0, green while bytes come.
  const rate = part('rate-badge')
  if (rate) rate.dataset.tone = model.bytesPerSecond > 0 ? 'ok' : 'idle'
  const mode = part('mode')
  if (mode) mode.title = model.live === undefined ? '' : modeText(model.live)
  const heights = barHeights(transfer)
  part('bars')
    ?.querySelectorAll<HTMLElement>('i')
    .forEach((bar, index) => {
      bar.style.setProperty('--v', heights[index] ?? '0%')
      bar.title = formatRate(transfer.bars[index] ?? 0)
    })
  return true
}
