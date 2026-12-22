import { checkListing } from "../lib/sample";
import { viewSample } from "../lib/setup";
import type { Scenario } from "../lib/scenario";

export default {
  name: "folder-listing",
  checks: "a folder with no index.html gets a listing to browse; a file of it opens in a tab of its own",
  async run(ctx) {
    const { chrome, page } = await viewSample(ctx);
    await checkListing(
      page,
      (suffix) => chrome.openedPage(suffix),
      (m) => ctx.log(m),
    );
  },
} satisfies Scenario;
