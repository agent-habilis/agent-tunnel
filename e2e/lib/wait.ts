// Waiting and asserting. A scenario fails at its first broken assertion.

/** Poll `probe` until it returns a truthy value, and return that value. */
export async function until<T>(
  what: string,
  probe: () => Promise<T | null | undefined | false> | T | null | undefined | false,
  timeoutMs = 60_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out after ${timeoutMs}ms: ${what}`);
    await Bun.sleep(200);
  }
}

/** Check that `check` stays true for `ms`. */
export async function holds(check: () => Promise<boolean> | boolean, what: string, ms = 3_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (!(await check())) throw new Error(`stopped holding: ${what}`);
    await Bun.sleep(200);
  }
}

export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`assertion failed: ${message}`);
}

/** `assert` for 2 values, with both in the message. */
export function assertEqual<T>(actual: T, expected: T, message: string) {
  const [a, e] = [JSON.stringify(actual), JSON.stringify(expected)];
  if (a !== e) throw new Error(`assertion failed: ${message}\n  expected ${e}\n  got      ${a}`);
}

/** A free TCP port on loopback, at the time of the call. */
export function freePort(): number {
  const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const port = server.port;
  server.stop(true);
  return port;
}

/** `2026-12-10 22:38:01.123`: the wall-clock prefix of a log line. */
export function stamp(): string {
  return new Date().toISOString().replace("T", " ").replace("Z", "");
}
