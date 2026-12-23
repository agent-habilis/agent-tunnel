import type { Page } from "../lib/browser";
import type { Scenario } from "../lib/scenario";
import { sampleFolder, shareFromHome } from "../lib/setup";
import { barSays, onWebRtc, sampleRenders } from "../lib/viewer";
import { until } from "../lib/wait";

export default {
  name: "browser-provider-gone",
  checks:
    "a viewer sees Stop sharing within 5 s, and a crashed provider tab within 20 s (Chrome: 10 s idle timeout of the data connection, seen in 11 to 13 s; Safari closes the window instead, so this part proves a closed tab only)",
  async run(ctx) {
    const [providerChrome, viewerChrome] = await Promise.all([ctx.browser("provider"), ctx.chrome("viewer")]);

    async function share(): Promise<{ provider: Page; viewer: Page }> {
      const provider = await providerChrome.newPage();
      const link = await shareFromHome(ctx, provider, "#share-folder", sampleFolder());
      const viewer = await viewerChrome.newPage(link);
      await sampleRenders(viewer);
      await onWebRtc(viewer);
      return { provider, viewer };
    }

    const stopped = await share();
    let started = Date.now();
    await stopped.provider.evaluate(`document.querySelector('#stop').click()`);
    // Stop sharing asks first.
    await stopped.provider.evaluate(`document.querySelector('#stop-confirm').click()`);
    await barSays(stopped.viewer, "disconnected", 5_000);
    // No dashboard with no share: the sharer is back on the landing page, which can share again.
    await until("the sharer is on the landing page after the stop", () =>
      stopped.provider.evaluate<boolean>(
        `location.pathname === '/' && !!document.querySelector('#share-folder') && !document.querySelector('#serving')`,
      ),
    );
    ctx.log(`Stop sharing: seen in ${((Date.now() - started) / 1000).toFixed(1)} s`);
    // Back is the dashboard's entry of the history: with no share, the landing page again.
    await stopped.provider.evaluate("history.back()");
    await until("Back to the dashboard leads to the landing page", () =>
      stopped.provider.evaluate<boolean>(`location.pathname === '/' && !!document.querySelector('#share-folder')`),
    );

    // A crash sends nothing: the viewer must notice the silence.
    const crashed = await share();
    started = Date.now();
    await crashed.provider.crash();
    await barSays(crashed.viewer, "disconnected", 20_000);
    ctx.log(`a crashed provider tab: seen in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  },
} satisfies Scenario;
