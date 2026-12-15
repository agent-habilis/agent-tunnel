// The usual starts of a scenario.

import type { Chrome, Page } from "./chrome";
import type { Provider } from "./provider";
import { type Context, SAMPLE_SITE } from "./scenario";
import { onWebRtc, sampleRenders } from "./viewer";
import { until } from "./wait";

export type Viewing = { provider: Provider; chrome: Chrome; page: Page };

/** A native provider of `fixtures/site`, and a Chrome that shows it. */
export async function viewSample(ctx: Context, args: string[] = []): Promise<Viewing> {
  const [provider, chrome] = await Promise.all([ctx.provider("provider", ["folder", SAMPLE_SITE, ...args]), ctx.chrome("viewer")]);
  const page = await chrome.page();
  const started = Date.now();
  await page.goto(provider.link);
  await sampleRenders(page);
  await onWebRtc(page);
  ctx.log(`the sample renders in ${Date.now() - started} ms`);
  return { provider, chrome, page };
}

/**
 * Share from the home page of a provider tab: click `button` (with a user gesture, as a folder
 * pick needs), and return the link. `setup` runs in the page first.
 */
export async function shareFromHome(ctx: Context, page: Page, button: string, setup = ""): Promise<string> {
  await page.navigate(ctx.homeUrl);
  if (setup) await page.evaluate(setup);
  const started = Date.now();
  await page.send("Runtime.evaluate", { expression: `document.querySelector('${button}').click()`, userGesture: true });
  const link = await until("the home page shows a link", () => page.evaluate<string>(`document.querySelector('#link')?.value ?? ''`));
  ctx.log(`the tab shares in ${Date.now() - started} ms: ${link}`);
  return link;
}
