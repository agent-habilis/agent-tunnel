import { SAMPLE_MS } from "../../web/src/client/utils/bar/index.ts";
import type { Page } from "../lib/browser";
import { viewSample } from "../lib/setup";
import { IDLE_RATE, barSays, onWebRtc, sampleRenders } from "../lib/viewer";
import type { Scenario } from "../lib/scenario";
import { assert } from "../lib/wait";

const rateOf = (tab: Page) => tab.evaluate<string>(`document.querySelector('#bar .rate')?.textContent ?? ''`);

export default {
  name: "folder-tabs",
  checks: "2 tabs on 1 link: each gets its requests over its own tunnel",
  async run(ctx) {
    const { chrome, page: first, provider } = await viewSample(ctx);
    const second = await chrome.newPage(provider.link);
    await sampleRenders(second);
    await onWebRtc(second);
    ctx.log("the second tab renders the site");

    /** Fetch a large file in `fetcher`: which bars show traffic? */
    async function trafficWhile(fetcher: Page) {
      const other = fetcher === first ? second : first;
      // Idle across a full sample: a bar shows the bytes of a burst only at its next sample, so
      // 1 idle read can come just after the bytes moved.
      const bothIdle = async () => (await rateOf(first)) === IDLE_RATE && (await rateOf(second)) === IDLE_RATE;
      for (;;) {
        if ((await bothIdle()) && (await Bun.sleep(SAMPLE_MS + 200), await bothIdle())) break;
        await Bun.sleep(200);
      }
      await fetcher.evaluate(
        `document.querySelector('#site').contentWindow.fetch('video/test-pattern.mp4').then((r) => r.arrayBuffer())`,
      );
      const seen = { fetcher: false, other: false };
      for (let i = 0; i < 12; i++) {
        if ((await rateOf(fetcher)) !== IDLE_RATE) seen.fetcher = true;
        if ((await rateOf(other)) !== IDLE_RATE) seen.other = true;
        await Bun.sleep(200);
      }
      return seen;
    }

    const fromFirst = await trafficWhile(first);
    const fromSecond = await trafficWhile(second);
    ctx.log(`traffic from tab 1: ${JSON.stringify(fromFirst)}, from tab 2: ${JSON.stringify(fromSecond)}`);
    assert(fromFirst.fetcher && fromSecond.fetcher, "the fetching tab shows its traffic");
    assert(!fromFirst.other && !fromSecond.other, "the other tab shows none");
    await second.close();
    await barSays(first, "connected");
  },
} satisfies Scenario;
