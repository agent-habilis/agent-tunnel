import type { Page } from "../lib/chrome";
import { SAMPLE_SITE, type Scenario } from "../lib/scenario";
import { barSays, sampleRenders } from "../lib/viewer";
import { assert, assertEqual, until } from "../lib/wait";
import { MESSAGE_MS } from "../../web/src/client/utils/wait-sign/index.ts";

/** Notes each sign that the viewer shows, from its first moment. */
const RECORD = `if (window === top) {
  window.__signs = []
  new MutationObserver(() => {
    const sign = document.querySelector('#message')?.dataset.message
    if (sign && sign !== window.__signs.at(-1)) window.__signs.push(sign)
  }).observe(document, { subtree: true, childList: true, attributes: true })
}`;

const signs = (page: Page) => page.evaluate<string[]>("window.__signs");

const says = (page: Page, sign: string) =>
  until(
    `the message is ${sign}`,
    () => page.evaluate<boolean>(`document.querySelector('#message')?.dataset.message === '${sign}'`),
    20_000,
  );

const ringIsOn = (page: Page) => page.evaluate<boolean>("document.querySelector('#wait').classList.contains('on')");

/** What the message shows, and what else is there with it. */
const message = (page: Page) =>
  page.evaluate(`({
    title: document.querySelector('#message [role=status] h1')?.textContent,
    button: document.querySelector('#message button')?.textContent,
    ring: document.querySelector('#wait').classList.contains('on'),
    bar: !!document.querySelector('#bar'),
  })`);

const MESSAGE = { title: "Waiting for the sharer", button: "Retry", ring: false, bar: false };

/** The sharer hangs (SIGSTOP), as a tab that the phone has stopped, and comes back (SIGCONT). */
export default {
  name: "viewer-waits",
  checks: "with no answer the viewer says so, goes on trying, and shows the page when the sharer is back",
  timeoutMs: 120_000,
  async run(ctx) {
    const provider = await ctx.provider("provider", ["folder", SAMPLE_SITE]);
    const page = await (await ctx.chrome("viewer")).page();
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: RECORD });

    ctx.log("the sharer is there: no message");
    await page.goto(provider.link);
    await sampleRenders(page);
    assertEqual((await signs(page)).includes("waiting"), false, "a good open shows no message");

    ctx.log("a part of the link is missing");
    await page.goto(`${provider.link.slice(0, -8)}/`);
    await says(page, "wrong-link");
    assertEqual(await ringIsOn(page), false, "no ring, as no try can help");

    ctx.log("the sharer hangs");
    provider.proc.pause(true);
    await page.goto(provider.link);
    assert(await ringIsOn(page), "the ring is there at once");
    await says(page, "waiting");
    assertEqual(await message(page), MESSAGE, "the message alone, with no ring and no status");

    ctx.log("Retry");
    await page.evaluate("document.querySelector('#message button').click()");
    await says(page, "none");
    assert(await ringIsOn(page), "the ring is back");
    await says(page, "waiting");
    assertEqual(await message(page), MESSAGE, "and the message after it");

    ctx.log("the first try is over, and the message stays");
    await Bun.sleep(30_000 - MESSAGE_MS);
    assertEqual(await message(page), MESSAGE, "still the message, and no status beside it");

    ctx.log("the sharer is back");
    provider.proc.pause(false);
    const back = Date.now();
    await sampleRenders(page);
    ctx.log(`the page shows ${((Date.now() - back) / 1000).toFixed(1)} s after the sharer is back`);
    await says(page, "none");
    await barSays(page, "connected");
  },
} satisfies Scenario;
