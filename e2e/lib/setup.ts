// The usual starts of a scenario.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import type { Browser, Page } from "./browser";
import type { Provider } from "./provider";
import { type Context, SAMPLE_SITE } from "./scenario";
import { onWebRtc, sampleRenders } from "./viewer";
import { until } from "./wait";

export type Viewing = { provider: Provider; chrome: Browser; page: Page };

/** A native provider of `fixtures/site`, and a Chrome that shows it. */
export async function viewSample(ctx: Context, args: string[] = []): Promise<Viewing> {
  const [provider, chrome] = await Promise.all([
    ctx.provider("provider", ["folder", SAMPLE_SITE, ...args]),
    ctx.browser("viewer"),
  ]);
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
  if (setup) {
    // A setup that fails says where the page runs: a share needs a secure context.
    await page.evaluate(setup).catch(async (error: Error) => {
      const where = await page
        .evaluate<string>("JSON.stringify({ href: location.href, origin: location.origin, secure: isSecureContext })")
        .catch(() => "nothing");
      throw new Error(`${error.message}; the tab is ${where}`);
    });
  }
  const describe = async (error: Error): Promise<never> => {
    const seen = await page
      .evaluate<string>(
        `JSON.stringify({
        href: location.href,
        status: document.querySelector('#status')?.textContent,
        buttonDisabled: document.querySelector(${JSON.stringify(button)})?.disabled,
        resources: performance.getEntriesByType('resource').filter((entry) => entry.name.includes('/sample/')).length,
        pending: performance.getEntriesByType('resource').filter((entry) => entry.responseEnd === 0).map((entry) => entry.name).slice(0, 5),
        online: navigator.onLine,
        ready: document.readyState,
        script: performance.getEntriesByType('resource').filter((entry) => entry.name.endsWith('/home.js')).map((entry) => [Math.round(entry.responseEnd), entry.transferSize]),
      })`,
      )
      .catch((failure: Error) => `nothing (${failure.message})`);
    throw new Error(`${error.message}; the tab shows ${seen}`);
  };
  await until("the home page is ready", () =>
    page.evaluate<boolean>(`document.querySelector(${JSON.stringify(button)})?.disabled === false`),
  ).catch(describe);
  const started = Date.now();
  await page.click(button);
  const link = await until("the home page shows a link", () =>
    page.evaluate<string>(`document.querySelector('#link')?.value ?? ''`),
  ).catch(describe);
  ctx.log(`the tab shares in ${Date.now() - started} ms: ${link}`);
  return link;
}

/** Every file under `dir`, as its path below `dir`. */
function filesUnder(dir: string, root = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesUnder(join(dir, entry.name), root) : [relative(root, join(dir, entry.name))],
  );
}

/**
 * A setup for {@link shareFromHome} that shares `fixtures/site` from the tab. Headless Chrome has
 * no folder picker to click, so the files go into a folder of the origin private file system, and
 * `showDirectoryPicker` returns it: a real `FileSystemDirectoryHandle`, on the real code path.
 */
export function sampleFolder(): string {
  const files = filesUnder(SAMPLE_SITE).map((path) => [path, readFileSync(join(SAMPLE_SITE, path)).toString("base64")]);
  return `(async () => {
    const root = await navigator.storage.getDirectory()
    await root.removeEntry('sample-site', { recursive: true }).catch(() => {})
    const site = await root.getDirectoryHandle('sample-site', { create: true })
    for (const [path, base64] of ${JSON.stringify(files)}) {
      const parts = path.split('/')
      let dir = site
      for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true })
      const writable = await (await dir.getFileHandle(parts.at(-1), { create: true })).createWritable()
      await writable.write(Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)))
      await writable.close()
    }
    window.showDirectoryPicker = async () => site
  })()`;
}
