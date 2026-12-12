import { checkVideo } from "../lib/sample";
import { viewSample } from "../lib/setup";
import type { Scenario } from "../lib/scenario";

export default {
  name: "folder-video",
  checks: "a video plays over byte ranges",
  async run(ctx) {
    const { page } = await viewSample(ctx);
    await page.front();
    await checkVideo(page, (m) => ctx.log(m));
  },
} satisfies Scenario;
