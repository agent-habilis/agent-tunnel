import { checkBarLayout } from "../lib/sample";
import { viewSample } from "../lib/setup";
import type { Scenario } from "../lib/scenario";

export default {
  name: "folder-bar-layout",
  checks: "the viewer status floats in the corner over a full-viewport site, and opens into a panel that fits down to 320 px",
  async run(ctx) {
    const { page } = await viewSample(ctx);
    await checkBarLayout(page, "viewer", (m) => ctx.log(m));
  },
} satisfies Scenario;
