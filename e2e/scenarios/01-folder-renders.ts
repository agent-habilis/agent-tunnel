import { viewSample } from "../lib/setup";
import { IDLE_RATE, barSays, frameFetch, readBar } from "../lib/viewer";
import type { Scenario } from "../lib/scenario";
import { assert, assertEqual, until } from "../lib/wait";

export default {
  name: "folder-renders",
  checks: "a folder renders with its CSS, JS and image, over WebRTC, and the bar shows traffic",
  async run(ctx) {
    const { page } = await viewSample(ctx);
    const bar = await barSays(page, "connected");
    ctx.log(`bar: ${bar.detail}`);
    assert(bar.detail.startsWith("WebRTC direct"), `the bar shows the WebRTC path (got ${bar.detail})`);

    ctx.log("a large file moves: the bar shows its rate");
    const big = frameFetch(page, "video/test-pattern.mp4");
    await until("the bar shows traffic", async () => (await readBar(page))?.rate !== IDLE_RATE);
    assertEqual((await big).status, 200, "the large file arrives");
  },
} satisfies Scenario;
