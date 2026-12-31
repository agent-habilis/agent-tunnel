import { CONNECT_TIMEOUT_MS } from "../../web/src/client/utils/reconnect/index.ts";
import { recordSockets, relaySockets } from "../lib/relay-sockets";
import { SAMPLE_SITE, type Scenario } from "../lib/scenario";
import { barSays, sampleRenders } from "../lib/viewer";
import { holds, until } from "../lib/wait";

/**
 * A try that the viewer gave up on can still connect. Here the first try is given up at once: the
 * tunnel it makes later must be closed, with its endpoints.
 */
export default {
  name: "viewer-late-tunnel",
  checks: "a tunnel that connects after the viewer gave up on it closes its relay connection",
  async run(ctx) {
    const provider = await ctx.provider("provider", ["folder", SAMPLE_SITE]);
    const page = await (await ctx.chrome("viewer")).page();
    await recordSockets(page);
    await page.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `const timer = window.setTimeout
        let given = false
        window.setTimeout = (run, ms, ...rest) => {
          if (ms !== ${CONNECT_TIMEOUT_MS} || given) return timer(run, ms, ...rest)
          given = true
          return timer(run, 0, ...rest)
        }`,
    });
    await page.goto(provider.link);
    await sampleRenders(page);
    await barSays(page, "connected");

    const only = async () => {
      const now = await relaySockets(page);
      return now.made === 2 && now.open === 1;
    };
    await until("only the tunnel in use has a relay connection", only, 30_000);
    await holds(only, "and it stays so");
  },
} satisfies Scenario;
