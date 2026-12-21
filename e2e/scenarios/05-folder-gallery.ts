import { checkGallery } from "../lib/sample";
import { viewSample } from "../lib/setup";
import type { Scenario } from "../lib/scenario";

export default {
  name: "folder-gallery",
  checks: "images load; the address bar and title follow; refresh, Back and deep links land right",
  async run(ctx) {
    const { chrome, page } = await viewSample(ctx);
    await checkGallery(
      page,
      (url) => chrome.newPage(url),
      (m) => ctx.log(m),
    );
  },
} satisfies Scenario;
