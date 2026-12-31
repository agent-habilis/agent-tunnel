import { CONNECT_TIMEOUT_MS } from "../../web/src/client/utils/reconnect/index.ts";
import { ignoreRemoteCloses, peerConnections, recordResources, relaySockets } from "../lib/relay-sockets";
import { SAMPLE_SITE, type Scenario } from "../lib/scenario";
import { barSays, sampleRenders } from "../lib/viewer";
import { holds, until } from "../lib/wait";

/**
 * A try that the viewer gave up on can still connect. Here the first try is given up at once: the
 * tunnel it makes later must be closed, with its endpoints.
 */
export default {
  name: "viewer-late-tunnel",
  checks: "a tunnel that connects after the viewer gave up on it closes its relay and peer connections",
  async run(ctx) {
    const provider = await ctx.provider("provider", ["folder", SAMPLE_SITE]);
    const page = await (await ctx.chrome("viewer")).page();
    await recordResources(page);
    await ignoreRemoteCloses(page);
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
    // Told at once, not by its idle timeout: the close went out before the peer connection ended.
    await provider.proc.waitFor(/- \w+ disconnected/, 4_000);

    const only = async () => {
      const [relays, peers] = await Promise.all([relaySockets(page), peerConnections(page)]);
      return relays.made === 2 && relays.open === 1 && peers.made === 2 && peers.open === 1;
    };
    await until("only the tunnel in use has a relay connection and a peer connection", only, 30_000);
    await holds(only, "and it stays so");
  },
} satisfies Scenario;
