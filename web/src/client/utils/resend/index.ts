/** 1 request of the page, and how to send it. `T` is a tunnel, `R` its response. */
export type Asked<T, R> = {
  method: string
  open: T
  ask(open: T): Promise<R>
  /** The tunnel that follows `lost`, once it is open. */
  nextAfter(lost: T): Promise<T>
  /** Nobody waits for the answer any more: the person went to another page, or it took too long. */
  hasLeft(): boolean
}

/**
 * The response to a request, which is sent again on the next tunnel if its own
 * is lost before the response starts. 1 time only, and only a request that
 * changes nothing: the provider may have had the first one.
 */
export async function askOnceMore<T extends { closed: boolean }, R>({
  method,
  open,
  ask,
  nextAfter,
  hasLeft,
}: Asked<T, R>): Promise<R> {
  try {
    return await ask(open)
  } catch (error) {
    // On an open tunnel, the failure is the provider's answer.
    if (!open.closed || (method !== 'GET' && method !== 'HEAD') || hasLeft()) throw error
    const next = await nextAfter(open)
    if (hasLeft()) throw error
    return await ask(next)
  }
}
