/**
 * The 2 cards of the connection on a listing page: Status and Transfer, as
 * the dashboard's Status and Upload cards show a share. The page (listing,
 * from either provider) holds them empty and hidden, as it has no script and
 * no tunnel; the viewer fills them here, and shows them. They take the place
 * of the floating status on that page.
 */
import { labelOf, toneOf, type BarModel } from '../bar/index.ts'
import { formatBytes, formatRate, modeText, modeWord } from '../format/index.ts'
import { peakOf, type Transfer } from '../transfer/index.ts'

/** The words of the cards, by their `data-s` part. */
export function cardTexts(model: BarModel, transfer: Transfer): Record<string, string> {
  const rate = formatRate(model.bytesPerSecond)
  return {
    label: labelOf(model),
    name: model.name ?? '—',
    path: model.detail,
    ping: model.ping ?? '—',
    rate,
    peak: formatRate(peakOf(transfer)),
    received: formatBytes(transfer.received),
    mode: model.live === undefined ? '—' : modeWord(model.live),
    'received-text': `${formatBytes(transfer.received)} received`,
    figure: rate,
  }
}

/** How high each bar is, in percent of the highest. */
export function barHeights(transfer: Transfer): string[] {
  const top = Math.max(...transfer.bars, 1)
  return transfer.bars.map((value) => `${(value / top) * 100}%`)
}

/** Fill the cards of `doc`, and show them. `false`: the page has none. */
export function fillStatusCards(doc: Document, model: BarModel, transfer: Transfer): boolean {
  const cards = doc.querySelector<HTMLElement>('[data-agent-tunnel-status]')
  if (!cards) return false
  const part = (name: string) => cards.querySelector<HTMLElement>(`[data-s="${name}"]`)
  for (const [name, text] of Object.entries(cardTexts(model, transfer))) {
    const element = part(name)
    // Only a change is written: the page is not laid out again for nothing.
    if (element && element.textContent !== text) element.textContent = text
  }
  const badge = part('badge')
  if (badge) badge.dataset.tone = toneOf(model)
  const mode = part('mode')
  if (mode) mode.title = model.live === undefined ? '' : modeText(model.live)
  const heights = barHeights(transfer)
  part('bars')
    ?.querySelectorAll<HTMLElement>('i')
    .forEach((bar, index) => {
      bar.style.setProperty('--v', heights[index] ?? '0%')
      bar.title = formatRate(transfer.bars[index] ?? 0)
    })
  cards.hidden = false
  return true
}
