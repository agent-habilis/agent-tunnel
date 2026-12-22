import { checkListing } from "../lib/sample";
import { viewSample } from "../lib/setup";
import type { Scenario } from "../lib/scenario";

export default {
  name: "folder-listing",
  checks: "a folder with no index.html gets a listing to browse",
  async run(ctx) {
    const { page } = await viewSample(ctx);
    await checkListing(page, (m) => ctx.log(m));
  },
} satisfies Scenario;
