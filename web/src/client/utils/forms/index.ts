import { siteRequest } from '../route/index.ts'

/**
 * Forms that the viewer sends itself. A browser does not give the service
 * worker the body of a form that a page posts: WebKit sends the head with its
 * `content-length` and no body bytes. So the shell catches the submit, sends
 * the form over the tunnel with its own body, and shows the answer in the
 * frame. This file holds the rules, with no DOM, so that tests run without a
 * browser. `shell.ts` holds the wiring.
 */

/** A redirect chain of a form post stops here. */
export const MAX_REDIRECTS = 5
/** How long an answer waits for the frame to ask for it. */
export const ANSWER_TTL_MS = 30_000
export const GONE_STATUS = 410
export const GONE_TEXT = 'This answer is gone. Go back and send the form again.\n'

const ANSWER_PARAM = '__post'
const URLENCODED = 'application/x-www-form-urlencoded'

/** What a `<form>` element has. */
export type FormLike = { method: string; target: string; enctype: string; action: string }
/** What a submit button has. An empty value means that the attribute is not set. */
export type SubmitterLike = { formMethod: string; formTarget: string; formEnctype: string; formAction: string } | null
export type Plan = { url: URL; enctype: string }

/**
 * The plan to send this form over the tunnel, or `null` when the browser
 * must do its default: a GET form, a dialog form, another target, or an
 * action that is not inside this frame.
 */
export function interceptPlan(form: FormLike, submitter: SubmitterLike, frameBase: string): Plan | null {
  const method = (submitter?.formMethod || form.method).toLowerCase()
  if (method !== 'post') return null
  const target = submitter?.formTarget || form.target
  if (target && target !== '_self') return null
  const enctype = (submitter?.formEnctype || form.enctype || URLENCODED).toLowerCase()
  let url: URL
  let base: URL
  try {
    url = new URL(submitter?.formAction || form.action)
    base = new URL(frameBase)
  } catch {
    return null
  }
  if (url.origin !== base.origin) return null
  if (siteRequest(url)) {
    if (!url.pathname.startsWith(base.pathname)) return null
    return { url, enctype }
  }
  // A root-absolute action, `/login`, resolves above the frame. The service
  // worker maps a request of the frame like this, so a form must too.
  return { url: new URL(base.pathname.replace(/\/$/, '') + url.pathname + url.search, base), enctype }
}

/** The body and the content type that a browser would send for these entries. */
export async function formBody(entries: FormData, enctype: string): Promise<{ contentType: string; bytes: Uint8Array }> {
  const pairs = [...entries].map(([name, value]): [string, string] => [name, typeof value === 'string' ? value : value.name])
  if (enctype === 'multipart/form-data') {
    // The browser makes the boundary and the parts.
    const request = new Request('http://form.invalid/', { method: 'POST', body: entries })
    return { contentType: request.headers.get('content-type')!, bytes: new Uint8Array(await request.arrayBuffer()) }
  }
  if (enctype === 'text/plain') {
    const text = pairs.map(([name, value]) => `${name}=${value}\r\n`).join('')
    return { contentType: 'text/plain', bytes: new TextEncoder().encode(text) }
  }
  return { contentType: URLENCODED, bytes: new TextEncoder().encode(new URLSearchParams(pairs).toString()) }
}

/**
 * What to do with the answer to a form post: `get` follows a redirect as a
 * GET, `repeat` posts the same body to the new place, `show` is the answer.
 */
export function nextStep(status: number, location: string | null): 'get' | 'repeat' | 'show' {
  if (!location) return 'show'
  if (status === 301 || status === 302 || status === 303) return 'get'
  if (status === 307 || status === 308) return 'repeat'
  return 'show'
}

/** `path` is a site path, with its query if it has one. */
export function withAnswerId(path: string, id: string): string {
  return `${path}${path.includes('?') ? '&' : '?'}${ANSWER_PARAM}=${id}`
}

/** The site path without the answer id, and the id, or `null`. */
export function splitAnswerId(path: string): { path: string; id: string | null } {
  const match = new RegExp(`([?&])${ANSWER_PARAM}=([0-9a-f]+)(&|$)`).exec(path)
  if (!match) return { path, id: null }
  const [whole, lead, id, tail] = match as unknown as [string, string, string, string]
  // `?__post=x&a=1` keeps its `?`, and `?a=1&__post=x` loses its `&`.
  const keep = tail === '&' ? lead : ''
  return { path: path.replace(whole, keep), id }
}

/**
 * The 1 live set of handlers. A new set takes the old one away first, so a
 * page that loads again, or a tunnel that is replaced, never leaves 2 behind.
 */
export class Latest {
  private stop: (() => void) | null = null

  set(stop: () => void): void {
    this.clear()
    this.stop = stop
  }

  clear(): void {
    const stop = this.stop
    this.stop = null
    stop?.()
  }
}

/**
 * The answers that wait for a frame to ask for them: 1 for each frame, once,
 * for a short time. An answer is a live response, not a copy, so nothing is
 * buffered here. An answer that nobody takes, or that a newer one replaces,
 * is cancelled.
 */
export class AnswerStore<T extends { cancel(): void }> {
  private readonly waiting = new Map<string, { id: string; answer: T; timer: ReturnType<typeof setTimeout> }>()

  constructor(private readonly ttlMs: number) {}

  /** Keep `answer` for `frame`, and return the id that asks for it. */
  put(frame: string, answer: T): string {
    this.drop(frame)
    const id = [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, '0')).join('')
    const timer = setTimeout(() => this.drop(frame), this.ttlMs)
    this.waiting.set(frame, { id, answer, timer })
    return id
  }

  /** The answer for `frame` and `id`, once. */
  take(frame: string, id: string): T | null {
    const entry = this.waiting.get(frame)
    if (!entry || entry.id !== id) return null
    clearTimeout(entry.timer)
    this.waiting.delete(frame)
    return entry.answer
  }

  private drop(frame: string): void {
    const entry = this.waiting.get(frame)
    if (!entry) return
    clearTimeout(entry.timer)
    this.waiting.delete(frame)
    entry.answer.cancel()
  }
}

export type ClientHints = { brands: { brand: string; version: string }[]; mobile: boolean; platform: string }
export type BrowserFacts = { origin: string; referer: string; userAgent: string; hints: ClientHints | null }

const ACCEPT_CHROME =
  'text/html,application/xhtml+xml,application/xml;q=0.9,image/jxl,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7'
const ACCEPT_WEBKIT = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'

/**
 * The headers that a browser sends for a form post of the page: the ones that the service
 * worker saw before the shell sent the form. An app reads them, `origin` for a CSRF check
 * for one. The provider maps `origin` and drops `referer`, as for any other request.
 * A browser that has client hints sends its own Accept, so `hints` also picks the Accept.
 */
export function formHeaders(contentType: string, { origin, referer, userAgent, hints }: BrowserFacts): [string, string][] {
  const headers: [string, string][] = [
    ['content-type', contentType],
    ['accept', hints ? ACCEPT_CHROME : ACCEPT_WEBKIT],
    ['origin', origin],
    ['referer', referer],
    ['user-agent', userAgent],
    ['upgrade-insecure-requests', '1'],
  ]
  if (hints) {
    headers.push(
      ['sec-ch-ua', hints.brands.map(({ brand, version }) => `"${brand}";v="${version}"`).join(', ')],
      ['sec-ch-ua-mobile', hints.mobile ? '?1' : '?0'],
      ['sec-ch-ua-platform', `"${hints.platform}"`],
    )
  }
  return headers
}
