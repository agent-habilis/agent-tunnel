import type { Page } from "../lib/chrome";
import type { Scenario } from "../lib/scenario";
import { shareFromHome } from "../lib/setup";
import { barSays, onWebRtc, sampleRenders } from "../lib/viewer";

export default {
  name: "browser-provider-gone",
  checks: "a viewer sees Stop sharing within 5 s, and a crashed provider tab within 20 s (10 s idle timeout of the data connection, seen in 11 to 13 s)",
  async run(ctx) {
    const [providerChrome, viewerChrome] = await Promise.all([ctx.chrome("provider"), ctx.chrome("viewer")]);

    async function share(): Promise<{ provider: Page; viewer: Page }> {
      const provider = await providerChrome.newPage();
      const link = await shareFromHome(ctx, provider, "#share-sample");
      const viewer = await viewerChrome.newPage(link);
      await sampleRenders(viewer);
      await onWebRtc(viewer);
      return { provider, viewer };
    }

    const stopped = await share();
    let started = Date.now();
    await stopped.provider.evaluate(`document.querySelector('#stop').click()`);
    await barSays(stopped.viewer, "disconnected", 5_000);
    ctx.log(`Stop sharing: seen in ${((Date.now() - started) / 1000).toFixed(1)} s`);

    // A crash sends nothing: the viewer must notice the silence. A crashed tab never answers the
    // command, so do not wait for a reply.
    const crashed = await share();
    started = Date.now();
    void crashed.provider.send("Page.crash").catch(() => {});
    await barSays(crashed.viewer, "disconnected", 20_000);
    ctx.log(`a crashed provider tab: seen in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  },
} satisfies Scenario;
