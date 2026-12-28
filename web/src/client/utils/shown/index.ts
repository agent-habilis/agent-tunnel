/**
 * What the frame's page was made from: a fingerprint of each answer that the
 * shell gave it. After a lost tunnel, the shell asks for the same files again
 * and compares, so a page whose files did not change stays as it is: no
 * reload, no blink, and its scroll and state stay.
 */

/** Past this, an answer is not compared: a video, or a large download. */
export const COMPARED_MAX_BYTES = 4 * 1024 * 1024
/** The answers remembered. The oldest go first. */
export const SHOWN_MAX_ENTRIES = 500

/** A running hash of the bytes of 1 answer (cyrb53): it tells an edit, and guards against nobody. */
export class Fingerprint {
  private a = 0xdeadbeef
  private b = 0x41c6ce57
  private size = 0

  constructor(private readonly status: number) {}

  add(bytes: Uint8Array): void {
    this.size += bytes.length
    if (this.size > COMPARED_MAX_BYTES) return
    // Each byte the page gets goes through here: an index and locals are several times faster than `for…of` and fields.
    let { a, b } = this
    for (let i = 0; i < bytes.length; i++) {
      const byte = bytes[i]!
      a = Math.imul(a ^ byte, 2654435761)
      b = Math.imul(b ^ byte, 1597334677)
    }
    this.a = a
    this.b = b
  }

  /** The bytes are too many to compare. */
  get tooBig(): boolean {
    return this.size > COMPARED_MAX_BYTES
  }

  /** The status counts too: a file that was missing, and is there now, is a change. */
  toString(): string {
    return `${this.status}:${this.size}:${(this.a >>> 0).toString(16)}:${(this.b >>> 0).toString(16)}`
  }
}

export type Shown = {
  headers: [string, string][]
  /** `null`: the answer broke off, so the page has a hole. */
  print: string | null
  /** An answer of a share's files, not of a server behind `port`. */
  file: boolean
}

/** Path → the last answer the page got for it. */
export class ShownAnswers {
  private readonly answers = new Map<string, Shown>()

  set(path: string, shown: Shown): void {
    this.answers.delete(path)
    this.answers.set(path, shown)
    if (this.answers.size > SHOWN_MAX_ENTRIES) this.answers.delete(this.answers.keys().next().value!)
  }

  delete(path: string): void {
    this.answers.delete(path)
  }

  /**
   * The answers to compare, of the files that the page `used`. What a script
   * fetched from a server is left out: an API answers anew each time, and
   * its page asks again by itself. A file that a script fetched counts.
   */
  toCompare(used: readonly Used[]): Map<string, Shown> {
    const found = new Map<string, Shown>()
    for (const { path, byScript } of used) {
      const shown = this.answers.get(path)
      if (shown && (shown.file || !byScript)) found.set(path, shown)
    }
    return found
  }
}

/** A file that a page used, by its path in the site. `byScript`: a script asked for it, or it is not known what did. */
export type Used = { path: string; byScript: boolean }

/**
 * The paths whose answer is not what the page shows. `ask` gives the
 * fingerprint of a path now.
 */
export async function changedPaths(
  shown: ReadonlyMap<string, Shown>,
  ask: (path: string, headers: [string, string][]) => Promise<string>,
): Promise<string[]> {
  const checks = [...shown].map(async ([path, { headers, print }]) =>
    print !== null && (await ask(path, headers)) === print ? null : path,
  )
  return (await Promise.all(checks)).filter((path) => path !== null)
}
