import { browserKind } from "../lib/browser";
import type { Scenario } from "../lib/scenario";
import { assert, assertEqual, until } from "../lib/wait";

type Offers = { picker: boolean; live: boolean; snapshot: boolean; sample: boolean };

export default {
  name: "home-offers-what-works",
  checks: "the home page offers the live-folder share only where the browser can pick a live folder (Chrome yes, Safari no)",
  async run(ctx) {
    const browser = await ctx.browser("viewer");
    const page = await browser.page();
    await page.navigate(ctx.homeUrl);
    const offers = await until("the home page shows its buttons", () =>
      page.evaluate<Offers | false>(`(() => {
        const shown = (id) => {
          const button = document.querySelector(id)
          return button !== null && !button.hidden && getComputedStyle(button).display !== 'none' && !button.disabled
        }
        const offers = {
          picker: typeof window.showDirectoryPicker === 'function',
          live: shown('#share-live'),
          snapshot: shown('#share-snapshot'),
          sample: shown('#share-sample'),
        }
        // The page offers nothing before its script ran.
        return document.querySelector('#share-sample')?.disabled === false && offers
      })()`),
    );
    ctx.log(`${browser.kind}: ${JSON.stringify(offers)}`);
    assertEqual(offers.live, offers.picker, "the live-folder share shows if and only if the browser has showDirectoryPicker");
    assert(offers.snapshot && offers.sample, "the shares that need no live picker show in every browser");
    assertEqual(offers.picker, browserKind() === "chrome", "only Chrome has showDirectoryPicker, of the 2 browsers under test");
  },
} satisfies Scenario;
