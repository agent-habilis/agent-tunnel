import { checkAudio } from "../lib/sample";
import { viewSample } from "../lib/setup";
import type { Scenario } from "../lib/scenario";

export default {
  name: "folder-audio",
  checks: "audio loads its metadata and seeks; a byte range gets a 206",
  async run(ctx) {
    const { page } = await viewSample(ctx);
    await page.front();
    await checkAudio(page, (m) => ctx.log(m));
  },
} satisfies Scenario;
