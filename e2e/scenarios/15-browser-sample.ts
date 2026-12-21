import type { Scenario } from "../lib/scenario";
import { sampleFolder, shareFromHome } from "../lib/setup";
import { barSays, sampleRenders } from "../lib/viewer";
import { assert, until } from "../lib/wait";

export default {
  name: "browser-sample",
  checks:
    "a tab shares the sample site as a folder; a second Chrome renders it over WebRTC; the dashboard counts it and lists it",
  async run(ctx) {
    const [providerChrome, viewerChrome] = await Promise.all([ctx.browser("provider"), ctx.chrome("viewer")]);
    const provider = await providerChrome.page();
    const link = await shareFromHome(ctx, provider, "#share-folder", sampleFolder());

    const viewer = await viewerChrome.page();
    await viewer.goto(link);
    await sampleRenders(viewer);
    const bar = await barSays(viewer, "connected");
    assert(bar.detail === "WebRTC", `the viewer is on WebRTC (got ${bar.detail})`);

    const dashboard = await until("the dashboard counts 1 viewer and lists it", async () => {
      const seen = await provider.evaluate<{ viewers: string; rows: string[] }>(`({
        viewers: document.querySelector('#st-viewers')?.textContent ?? '',
        rows: [...document.querySelectorAll('.connection-who .strong')].map((name) => name.textContent),
      })`);
      return seen.viewers === "1" && seen.rows.length === 1 && seen;
    });
    ctx.log(`dashboard: 1 viewer, ${dashboard.rows[0]}`);
    // The floating status is the viewer's: the sharer has the dashboard.
    assert(!(await provider.evaluate<boolean>("!!document.querySelector('#bar')")), "the sharer shows no floating status");
  },
} satisfies Scenario;
