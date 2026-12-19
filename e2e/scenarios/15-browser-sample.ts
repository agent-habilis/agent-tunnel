import { checkBarLayout } from "../lib/sample";
import type { Scenario } from "../lib/scenario";
import { shareFromHome } from "../lib/setup";
import { barSays, sampleRenders } from "../lib/viewer";
import { assert, until } from "../lib/wait";

export default {
  name: "browser-sample",
  checks: "a tab shares the sample site; a second Chrome renders it over WebRTC; the provider bar counts it",
  async run(ctx) {
    const [providerChrome, viewerChrome] = await Promise.all([ctx.chrome("provider"), ctx.chrome("viewer")]);
    const provider = await providerChrome.page();
    const link = await shareFromHome(ctx, provider, "#share-sample");

    const viewer = await viewerChrome.page();
    await viewer.goto(link);
    await sampleRenders(viewer);
    const bar = await barSays(viewer, "connected");
    assert(bar.detail.startsWith("WebRTC direct"), `the viewer is on WebRTC (got ${bar.detail})`);

    const providerBar = await until("the provider bar counts 1 viewer", async () => {
      const text = await provider.evaluate<string>(
        `[...document.querySelectorAll('#bar .state-text, #bar .detail, #bar .rate')].map((part) => part.textContent).join(' │ ')`,
      );
      return text.includes("1 viewer") && text;
    });
    ctx.log(`provider bar: ${providerBar}`);
    assert(providerBar.startsWith("sharing"), "the provider bar says sharing");
    await checkBarLayout(provider, "provider", (m) => ctx.log(m));
  },
} satisfies Scenario;
