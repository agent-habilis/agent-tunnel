import type { Page } from "../lib/chrome";
import type { Scenario } from "../lib/scenario";
import { sampleFolder, shareFromApp } from "../lib/setup";
import { barSays, sampleRenders } from "../lib/viewer";
import { assert, until } from "../lib/wait";

/**
 * Run before any script of each page: Safari before 27.3 has no explicit resource management.
 * `Symbol.dispose` cannot be deleted, so `Symbol` is replaced by a copy without it. Errors are
 * kept for the test to read.
 */
const OLD_SAFARI = `(() => {
  window.__errors = []
  addEventListener('error', (event) => window.__errors.push(String(event.message)))
  addEventListener('unhandledrejection', (event) => window.__errors.push(String(event.reason)))
  delete window.DisposableStack
  delete window.AsyncDisposableStack
  delete window.SuppressedError
  const Native = Symbol
  const Copy = function Symbol(description) { return Native(description) }
  for (const key of Reflect.ownKeys(Native)) {
    if (['length', 'name', 'prototype', 'dispose', 'asyncDispose'].includes(key)) continue
    Object.defineProperty(Copy, key, Object.getOwnPropertyDescriptor(Native, key))
  }
  Copy.prototype = Native.prototype
  window.Symbol = Copy
  window.__removed = typeof DisposableStack === 'undefined' && typeof AsyncDisposableStack === 'undefined'
    && typeof SuppressedError === 'undefined' && !('dispose' in Symbol) && !('asyncDispose' in Symbol)
})()`;

async function withoutDisposables(page: Page) {
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: OLD_SAFARI });
}

async function noErrors(page: Page, what: string) {
  const errors = await page.evaluate<string[]>("window.__errors");
  assert(errors.length === 0, `${what} has no script error (got ${errors.join(" / ")})`);
}

export default {
  name: "browser-no-disposable",
  checks: "without DisposableStack and Symbol.dispose, as in Safari before 27.3, the landing page runs, and the app shares",
  async run(ctx) {
    const [providerChrome, viewerChrome] = await Promise.all([ctx.chrome("provider"), ctx.chrome("viewer")]);
    const provider = await providerChrome.page();
    await withoutDisposables(provider);
    await provider.navigate(ctx.homeUrl);
    assert(await provider.evaluate<boolean>("window.__removed"), "the features are gone before the page's scripts");
    // The page's script installs it, and mounts the router in the same turn.
    await until("the home page's script installs DisposableStack", () =>
      provider.evaluate<boolean>("typeof DisposableStack === 'function'"),
    );
    await noErrors(provider, "the home page");

    const link = await shareFromApp(ctx, provider, "#share-folder", sampleFolder());
    const viewer = await viewerChrome.page();
    await withoutDisposables(viewer);
    await viewer.goto(link);
    await sampleRenders(viewer);
    await barSays(viewer, "connected");
    await noErrors(viewer, "the viewer");
    await noErrors(provider, "the sharing tab");
  },
} satisfies Scenario;
