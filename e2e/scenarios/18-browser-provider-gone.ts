import type { Page } from "../lib/chrome";
import type { Scenario } from "../lib/scenario";
import { sampleFolder, shareFromHome } from "../lib/setup";
import { barSays, sampleRenders } from "../lib/viewer";

export default {
  name: "browser-provider-gone",
  checks: "a viewer sees Stop sharing within 5 s, and a crashed provider tab within 15 s",
  async run(ctx) {
    const [providerChrome, viewerChrome] = await Promise.all([ctx.chrome("provider"), ctx.chrome("viewer")]);

    async function share(): Promise<{ provider: Page; viewer: Page }> {
      const provider = await providerChrome.newPage();
      const link = await shareFromHome(ctx, provider, "#share-folder", sampleFolder());
      const viewer = await viewerChrome.newPage(link);
      await sampleRenders(viewer);
      await barSays(viewer, "connected");
      return { provider, viewer };
    }

    const stopped = await share();
    let started = Date.now();
    await stopped.provider.evaluate(`document.querySelector('#stop').click()`);
    // Stop sharing asks first.
    await stopped.provider.evaluate(`document.querySelector('#stop-confirm').click()`);
    await barSays(stopped.viewer, "disconnected", 5_000);
    ctx.log(`Stop sharing: seen in ${((Date.now() - started) / 1000).toFixed(1)} s`);

    // A crash sends nothing: the viewer must notice the silence. A crashed tab never answers the
    // command, so do not wait for a reply.
    const crashed = await share();
    started = Date.now();
    void crashed.provider.send("Page.crash").catch(() => {});
    await barSays(crashed.viewer, "disconnected", 15_000);
    ctx.log(`a crashed provider tab: seen in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  },
} satisfies Scenario;
