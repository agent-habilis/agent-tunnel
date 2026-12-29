/**
 * Safari offers Reader for what it finds when it looks at a page, which it does
 * once, a while after the address of the top page changes. No markup of a
 * rendered file keeps it from taking the file for an article, so in the shell
 * the file is shown only when that look is over.
 */
export const LOOK_MS = 2000

/** The event of a frame's window: the shell's address names another file now. */
export const FILE_MOVED = 'agent-tunnel-moved'

type Shell = Window & { agentTunnelMovedAt?: number }

/** The shell changed the address that the reader, and Safari, see. */
export function noteMove(shell: Window): void {
  ;(shell as Shell).agentTunnelMovedAt = shell.performance.now()
}

/** What is left of Safari's look in the shell of `view`, in ms: 0 for a browser that is not Safari. */
export function lookLeft(view: Window): number {
  // Safari alone has it, and Reader.
  if (!('GestureEvent' in view)) return 0
  try {
    const shell = view.top as Shell | null
    if (!shell || shell === view) return 0
    // A shell that changed nothing yet was looked at from its load: 0 on its clock.
    return Math.max(0, (shell.agentTunnelMovedAt ?? 0) + LOOK_MS - shell.performance.now())
  } catch {
    return 0
  }
}
