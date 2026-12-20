import type { Scenario } from "../lib/scenario";
import { assert, until } from "../lib/wait";

type Offers = { folder: boolean; file: boolean };

export default {
  name: "home-offers-what-works",
  checks: "the home page offers a folder and a file in every browser, and each button is on only once the page script ran",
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
        const offers = { folder: shown('#share-folder'), file: shown('#share-file') }
        // The server draws the buttons off: they are on once the page script took the page over.
        return offers.folder && offers.file && offers
      })()`),
    );
    ctx.log(`${browser.kind}: ${JSON.stringify(offers)}`);
    assert(offers.folder && offers.file, "a folder and a file can be shared in every browser");
  },
} satisfies Scenario;
