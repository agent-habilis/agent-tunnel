import { checkAudio, checkGallery, checkListing, checkVideo } from "../lib/sample";
import type { Scenario } from "../lib/scenario";
import { sampleFolder, shareFromHome } from "../lib/setup";
import { onWebRtc, sampleRenders } from "../lib/viewer";

export default {
  name: "browser-sample-site",
  checks: "the sample site from a browser provider: audio, video, gallery, deep links, listing",
  timeoutMs: 180_000,
  async run(ctx) {
    const [providerChrome, viewerChrome] = await Promise.all([ctx.browser("provider"), ctx.chrome("viewer")]);
    const link = await shareFromHome(ctx, await providerChrome.page(), "#share-folder", sampleFolder());
    const viewer = await viewerChrome.page();
    const log = (m: string) => ctx.log(m);
    // Each check starts from the home, and Chrome plays media only in the front tab.
    const home = async () => {
      await viewer.front();
      await viewer.goto(link);
      await sampleRenders(viewer);
      await onWebRtc(viewer);
    };
    await home();
    await checkAudio(viewer, log);
    await home();
    await checkVideo(viewer, log);
    await home();
    await checkGallery(viewer, (url) => viewerChrome.newPage(url), log);
    await home();
    await checkListing(viewer, (suffix) => viewerChrome.openedPage(suffix), log);
  },
} satisfies Scenario;
