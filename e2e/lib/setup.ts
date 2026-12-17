// The usual starts of a scenario.

import type { Browser, Page } from "./browser";
import type { Provider } from "./provider";
import { type Context, SAMPLE_SITE } from "./scenario";
import { onWebRtc, sampleRenders } from "./viewer";
import { until } from "./wait";

export type Viewing = { provider: Provider; chrome: Browser; page: Page };

/** A native provider of `fixtures/site`, and a Chrome that shows it. */
export async function viewSample(ctx: Context, args: string[] = []): Promise<Viewing> {
  const [provider, chrome] = await Promise.all([ctx.provider("provider", ["folder", SAMPLE_SITE, ...args]), ctx.browser("viewer")]);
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
  const describe = async (error: Error): Promise<never> => {
    const seen = await page
      .evaluate<string>(`JSON.stringify({
        href: location.href,
        status: document.querySelector('#status')?.textContent,
        buttonDisabled: document.querySelector(${JSON.stringify(button)})?.disabled,
        resources: performance.getEntriesByType('resource').filter((entry) => entry.name.includes('/sample/')).length,
        pending: performance.getEntriesByType('resource').filter((entry) => entry.responseEnd === 0).map((entry) => entry.name).slice(0, 5),
        online: navigator.onLine,
        ready: document.readyState,
        script: performance.getEntriesByType('resource').filter((entry) => entry.name.endsWith('/home.js')).map((entry) => [Math.round(entry.responseEnd), entry.transferSize]),
      })`)
      .catch((failure: Error) => `nothing (${failure.message})`);
    throw new Error(`${error.message}; the tab shows ${seen}`);
  };
  await until("the home page is ready", () => page.evaluate<boolean>(`document.querySelector(${JSON.stringify(button)})?.disabled === false`)).catch(describe);
  const started = Date.now();
  await page.click(button);
  const link = await until("the home page shows a link", () => page.evaluate<string>(`document.querySelector('#link')?.value ?? ''`)).catch(describe);
  ctx.log(`the tab shares in ${Date.now() - started} ms: ${link}`);
  return link;
}
