import { checkBarLayout } from "../lib/sample";
import { viewSample } from "../lib/setup";
import type { Scenario } from "../lib/scenario";

export default {
  name: "folder-bar-layout",
  checks: "the viewer bar fits from 1024 px down to 320 px, and drops its parts in order",
  async run(ctx) {
    const { page } = await viewSample(ctx);
    await checkBarLayout(page, "viewer", (m) => ctx.log(m));
  },
} satisfies Scenario;
