// The usual starts of a scenario.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import type { Chrome, Page } from "./chrome";
import type { Provider } from "./provider";
import { type Context, SAMPLE_SITE } from "./scenario";
import { sampleRenders } from "./viewer";
import { until } from "./wait";

export type Viewing = { provider: Provider; chrome: Chrome; page: Page };

/** A native provider of `fixtures/site`, and a Chrome that shows it. */
export async function viewSample(ctx: Context, args: string[] = []): Promise<Viewing> {
  const [provider, chrome] = await Promise.all([
    ctx.provider("provider", ["folder", SAMPLE_SITE, ...args]),
    ctx.chrome("viewer"),
  ]);
  const page = await chrome.page();
  const started = Date.now();
  await page.goto(provider.link);
  await sampleRenders(page);
  ctx.log(`the sample renders in ${Date.now() - started} ms`);
  return { provider, chrome, page };
}

/**
 * Share from the page of the app: click `button` (with a user gesture, as a folder pick needs), and
 * return the link. `setup` runs in the page first. The page comes as HTML, and a click does nothing
 * before its script runs: click until the button is busy.
 */
export async function shareFromApp(ctx: Context, page: Page, button: string, setup = ""): Promise<string> {
  await page.navigate(ctx.appUrl);
  if (setup) await page.evaluate(setup);
  const started = Date.now();
  const click = `(() => { const button = document.querySelector('${button}'); if (button && !button.disabled) button.click() })()`;
  const link = await until("the dashboard shows a link", async () => {
    await page.send("Runtime.evaluate", { expression: click, userGesture: true });
    return page.evaluate<string>(`document.querySelector('#link')?.value ?? ''`);
  });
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
 * A setup for {@link shareFromApp} that shares `fixtures/site` from the tab. Headless Chrome has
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
