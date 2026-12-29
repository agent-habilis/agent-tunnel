import { isRaw } from '../markdown/address/index.ts'
import { HOST_TAG } from '../markdown/assets/index.ts'
import { isMarkdownName } from '../markdown/kind/index.ts'
import { fileName, shellLinkFor } from '../route/index.ts'

/**
 * Safari offers Reader for what it finds when it looks at a page, which it does
 * once, a while after the address of the top page changes. No markup of a
 * rendered file keeps it from taking the file for an article, so in the shell
 * the file is shown only when that look is over.
 */
export const LOOK_MS = 2000

/** The event of a frame's window: the shell's address names another file now. */
export const FILE_MOVED = 'agent-tunnel-moved'

type Shell = Window & { agentTunnelMovedAt?: number; agentTunnelMovedTo?: string }

/**
 * The shell that `view` is in, where Safari looks at it: `null` in another
 * browser, which has no Reader, and for a page that has no shell or is kept
 * apart from it.
 */
function shellOf(view: Window): Shell | null {
  // Safari alone has it.
  if (!('GestureEvent' in view)) return null
  try {
    const shell = view.top as Shell | null
    // The viewer alone has its ring there: a shared site's own page can be the top
    // page of a tab. And a file in a frame of a shared page is not what the address names.
    return shell && shell !== view && view.parent === shell && 'agentTunnelWait' in shell ? shell : null
  } catch {
    return null
  }
}

/** The shell changed the address that the reader, and Safari, see. */
export function noteMove(shell: Window): void {
  ;(shell as Shell).agentTunnelMovedAt = shell.performance.now()
  ;(shell as Shell).agentTunnelMovedTo = shell.location.href
}

/** The address of `shell` at its last noted move. */
export function movedTo(shell: Window): string | undefined {
  return (shell as Shell).agentTunnelMovedTo
}

/**
 * The address that `shell` is to take for the frame at `url`, or `null` for none.
 * In Safari each change of it brings a look at the page, so a place in a
 * Markdown file, as a tap on a heading's link names one, is not written there.
 * A link that came with such a place keeps it, and `#~raw` is a view, not one.
 */
export function addressFor(shell: Window, frame: Window, url: URL): string | null {
  const link = shellLinkFor(url)
  const { pathname, search, hash } = shell.location
  if (!link || link === pathname + search + hash) return null
  const onlyPlace =
    'GestureEvent' in shell &&
    link.split('#')[0] === pathname + search &&
    !isRaw(url.hash) &&
    !isRaw(hash) &&
    isMarkdownName(fileName(url.pathname)) &&
    frame.document.querySelector(HOST_TAG) !== null
  return onlyPlace ? null : link
}

/**
 * A file's own page starts. The shell's address names it from now, not from
 * the page's load, which a slow image holds back.
 */
export function moveAtStart(view: Window, url: URL): void {
  const shell = shellOf(view)
  const link = shell && addressFor(shell, view, url)
  if (!shell || !link) return
  shell.history.replaceState(null, '', link)
  shell.document.title = view.document.title || 'agent-tunnel'
  noteMove(shell)
}

/** The whole shell of `view` came back from the browser's cache: Safari looks again. */
export function noteShown(view: Window): void {
  const shell = shellOf(view)
  if (shell) noteMove(shell)
}

/** Whether the shell's address is the one of the file at `url`: not of a file that loads in its place. */
export function isNamed(view: Window, url: URL): boolean {
  const shell = shellOf(view)
  const link = shellLinkFor(url)
  return !shell || !link || link.split('#')[0] === shell.location.pathname + shell.location.search
}

/** What is left of Safari's look in the shell of `view`, in ms. */
export function lookLeft(view: Window): number {
  const shell = shellOf(view)
  // A shell that changed nothing yet was looked at from its load: 0 on its clock.
  return shell ? Math.max(0, (shell.agentTunnelMovedAt ?? 0) + LOOK_MS - shell.performance.now()) : 0
}
