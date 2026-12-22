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
  const rate = formatRate(model.bytesPerSecond)
  const { digits, unit } = rateParts(model.bytesPerSecond)
  return {
    label: labelOf(model),
    name: model.name ?? '—',
    path: model.detail,
    ping: model.ping ?? '—',
    rate,
    peak: formatRate(peakOf(transfer)),
    received: formatBytes(transfer.received),
    mode: model.live === undefined ? '—' : modeWord(model.live),
    'rate-digits': digits,
    'rate-unit': unit,
  }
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
  // A page from a provider of before the split has 1 text in the figure, and
  // no part for the digits or the unit: write the whole rate there.
  const figure = part('figure')
  if (figure && !part('rate-digits')) {
    const text = formatRate(model.bytesPerSecond)
    if (figure.textContent !== text) figure.textContent = text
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
