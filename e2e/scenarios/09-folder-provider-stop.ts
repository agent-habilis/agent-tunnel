import { viewSample } from "../lib/setup";
import { barSays } from "../lib/viewer";
import type { Scenario } from "../lib/scenario";

export default {
  name: "folder-provider-stop",
  checks: "the viewer says disconnected within 5 s of a provider stop",
  async run(ctx) {
    const { provider, page } = await viewSample(ctx);
    await barSays(page, "connected");
    const stopped = Date.now();
    await provider.stop();
    await barSays(page, "disconnected", 5_000);
    ctx.log(`disconnected ${((Date.now() - stopped) / 1000).toFixed(1)} s after the stop`);
  },
} satisfies Scenario;
