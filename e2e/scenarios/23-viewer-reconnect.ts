import type { Scenario } from "../lib/scenario";
import { viewSample } from "../lib/setup";
import { barSays, sampleRenders } from "../lib/viewer";
import { assert } from "../lib/wait";

/**
 * A provider that hangs (SIGSTOP, as a laptop that sleeps) loses its viewer. When it comes back
 * (SIGCONT), the viewer connects again on the same link, with no action from the user.
 */
export default {
  name: "viewer-reconnect",
  checks: "a viewer that lost its provider keeps trying, and connects again when it comes back",
  async run(ctx) {
    const { provider, page } = await viewSample(ctx);
    await barSays(page, "connected");

    provider.proc.pause(true);
    const paused = Date.now();
    const lost = await barSays(page, "disconnected", 90_000);
    ctx.log(`disconnected ${((Date.now() - paused) / 1000).toFixed(1)} s after the pause`);
    assert(lost.detail.startsWith("reconnecting"), `the bar says that it reconnects (got ${lost.detail})`);

    // Long enough for at least 1 failed try, so the backoff runs too.
    await Bun.sleep(5_000);
    provider.proc.pause(false);
    const resumed = Date.now();
    await barSays(page, "connected", 60_000);
    ctx.log(`connected again ${((Date.now() - resumed) / 1000).toFixed(1)} s after the resume`);
    await sampleRenders(page);
  },
} satisfies Scenario;
