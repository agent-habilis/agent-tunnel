import { ignoreRemoteCloses, peerConnections, recordResources, relaySockets } from "../lib/relay-sockets";
import { SAMPLE_SITE, type Scenario } from "../lib/scenario";
import { barSays, sampleRenders } from "../lib/viewer";
import { assert, holds, until } from "../lib/wait";

/** A viewer that connects again closes the endpoints of the tunnel it lost. */
export default {
  name: "viewer-reconnect-closes-old",
  checks: "after a new connection, the viewer keeps 1 relay and 1 peer connection: the old tunnel closed its own",
  timeoutMs: 180_000,
  async run(ctx) {
    const provider = await ctx.provider("provider", ["folder", SAMPLE_SITE]);
    const page = await (await ctx.chrome("viewer")).page();
    await recordResources(page);
    await ignoreRemoteCloses(page);
    await page.goto(provider.link);
    await sampleRenders(page);
    await barSays(page, "connected");
    const first = await relaySockets(page);
    assert(first.open === 1, `1 tunnel has 1 relay connection (got ${JSON.stringify(first)})`);

    provider.proc.pause(true);
    await barSays(page, "disconnected", 90_000);
    provider.proc.pause(false);
    await barSays(page, "connected", 60_000);

    const only = async () => {
      const [relays, peers] = await Promise.all([relaySockets(page), peerConnections(page)]);
      return relays.made > first.made && relays.open === 1 && peers.open === 1;
    };
    await until("only the new tunnel has a relay connection and a peer connection", only, 30_000);
    await holds(only, "and it stays so");
    await sampleRenders(page);
  },
} satisfies Scenario;
