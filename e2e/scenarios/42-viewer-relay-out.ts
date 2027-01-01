import { CONNECT_TIMEOUT_MS, TRIES } from "../../web/src/client/utils/reconnect/index.ts";
import { recordResources, relaySockets } from "../lib/relay-sockets";
import { SAMPLE_SITE, type Scenario } from "../lib/scenario";
import { barSays, sampleRenders } from "../lib/viewer";
import { assert, holds, until } from "../lib/wait";

/** Longer than the waits between 2 tries of a relay connection, so an endpoint left over shows. */
const SETTLE_MS = 20_000;

/**
 * With the relay out of reach a try to connect waits for it, without an end of its own. Each try
 * must still end, and close its endpoint: else they all connect once the relay is back.
 */
export default {
  name: "viewer-relay-out",
  checks: "tries while the relay is out of reach leave no endpoint behind",
  timeoutMs: 180_000,
  async run(ctx) {
    const provider = await ctx.provider("provider", ["folder", SAMPLE_SITE]);
    const page = await (await ctx.chrome("viewer")).page();
    await recordResources(page);
    // The viewer's limit and the longer one of the tunnel, both short while the relay is out. The
    // patch cannot tell whose timer it is: one of iroh with such a length is shortened too.
    await page.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.__relayOut = true
        window.__given = 0
        const timer = window.setTimeout
        window.setTimeout = (run, ms, ...rest) => {
          const limit = window.__relayOut && ms >= ${CONNECT_TIMEOUT_MS} && ms < ${CONNECT_TIMEOUT_MS} + 10000
          return timer(run, limit ? 2000 + (ms - ${CONNECT_TIMEOUT_MS}) : ms, ...rest)
        }
        const warn = console.warn
        console.warn = (...args) => {
          if (String(args[0]).includes('no connection, trying again')) window.__given++
          warn.apply(console, args)
        }`,
    });
    await page.goto(provider.link);
    await until("3 tries are given up", () => page.evaluate<boolean>("window.__given >= 3"), 60_000);
    // Time for the last one to reach the limit of the tunnel too.
    await Bun.sleep(6_000);
    await page.evaluate("void (window.__relayOut = false)");
    await barSays(page, "connected", 90_000);
    await sampleRenders(page);
    await Bun.sleep(SETTLE_MS);

    // A try that had ended could not reach the relay now. The ones that can are those that ran side by
    // side while the relay came back, the tunnel in use among them, and 1 that was just given up.
    const { made } = await relaySockets(page);
    assert(made <= TRIES + 1, `the tries that were given up have ended (${made} reached the relay)`);

    const only = async () => (await relaySockets(page)).open === 1;
    await until("only the tunnel in use has a relay connection", only, 10_000);
    await holds(only, "and it stays so");
  },
} satisfies Scenario;
