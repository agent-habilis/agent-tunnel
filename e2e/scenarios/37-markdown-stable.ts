import type { Page } from "../lib/chrome";
import type { Context, Scenario } from "../lib/scenario";
import { SAMPLE_SITE } from "../lib/scenario";
import { floatingStatus, h1Is, inFrame, tap } from "../lib/viewer";
import { assert, assertEqual, until } from "../lib/wait";

type Seen = { height: number; diagrams: number; maths: number; fonts: string; ms: number; own: number };

/**
 * In each document, each frame where the article can be seen: how tall the file
 * is, how many sources that are to be drawn show, and whether fonts still load.
 */
const RECORD = `(() => {
  const seen = window.__seen = []
  const tick = () => {
    requestAnimationFrame(tick)
    const host = document.getElementById('agent-tunnel-file') ?? document.querySelector('agent-tunnel-md:not([data-layer])')
    const article = host?.shadowRoot?.querySelector('.md')
    if (!article || article.getClientRects().length === 0 || getComputedStyle(article).visibility !== 'visible') return
    const undrawn = (selector) => [...article.querySelectorAll(selector)].filter((code) =>
      !code.closest('details:not([open])') && !code.classList.contains('md-math-error') &&
      !code.closest('.md-code')?.previousElementSibling?.matches('.md-note') &&
      code.getClientRects().length > 0 && getComputedStyle(code).visibility === 'visible').length
    const ms = Math.round(performance.timeOrigin + performance.now() - top.performance.timeOrigin)
    seen.push({ height: host.scrollHeight, diagrams: undrawn('code.language-mermaid'), maths: undrawn('code[class^="language-math"]'), fonts: document.fonts.status, ms, own: Math.round(performance.now()) })
  }
  requestAnimationFrame(tick)
})()`;

/** The longest a file is kept unseen. */
const LIMIT_MS = 5000;
/** Long enough for all that is drawn late to have moved the page. */
const SETTLE_MS = 4000;

async function prepare(page: Page, rate: number) {
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: RECORD });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 780, deviceScaleFactor: 2, mobile: true });
  await page.send("Emulation.setCPUThrottlingRate", { rate });
}

async function watched(read: () => Promise<Seen[] | null>): Promise<Seen[]> {
  await until("the file shows", async () => ((await read())?.length ?? 0) > 0, 30_000);
  await Bun.sleep(SETTLE_MS);
  return (await read())!;
}

const inTheFrame = (page: Page) => () => inFrame<Seen[]>(page, "win.__seen");

/** A tap on a link of the folder's page to `href`. */
async function tapTo(page: Page, href: string) {
  await inFrame(
    page,
    `(() => { const a = doc.createElement('a'); a.id = 'to'; a.href = ${JSON.stringify(href)}; a.textContent = 'to'; doc.body.prepend(a); win.__seen.length = 0 })()`,
  );
  await tap(page, "#to");
}

/**
 * Seen once, as it stays, and before the limit: past it the file shows as far as
 * it is drawn, so a machine that slow checks less, and that is a failure. `from`:
 * when the reader asked for it, on the clock of the frames. With no `from`, the
 * clock is the one of the file's own page, as the product's limit is: the time to
 * reach the provider does not count.
 */
function check(ctx: Context, what: string, seen: Seen[], from?: number) {
  const heights = [...new Set(seen.map((frame) => frame.height))];
  const waited = from === undefined ? seen[0]!.own : seen[0]!.ms - from;
  ctx.log(`${what}: first seen after ${waited} ms; heights ${heights.join(" ")}`);
  const diagrams = Math.max(...seen.map((frame) => frame.diagrams));
  const first = waited < LIMIT_MS ? "before the limit" : `too late: ${waited} ms after the ask, the limit is ${LIMIT_MS} ms`;
  const maths = Math.max(...seen.map((frame) => frame.maths));
  return {
    what,
    got: { first, heights: heights.length, diagrams, maths, fonts: seen[0]!.fonts },
    want: { first: "before the limit", heights: 1, diagrams: 0, maths: 0, fonts: "loaded" },
  };
}

/** The time on the clock of the frames, which is the shell's. */
const now = (page: Page) => page.evaluate<number>("Math.round(performance.now())");

export default {
  name: "folder-markdown-stable",
  checks: "a Markdown file is first seen as it stays: no source that turns into a drawing, and nothing moves",
  timeoutMs: 240_000,
  async run(ctx) {
    const provider = await ctx.provider("provider", ["folder", SAMPLE_SITE]);
    const chrome = await ctx.chrome("viewer");
    const page = await chrome.page();
    await prepare(page, 4);
    const results: ReturnType<typeof check>[] = [];

    for (const file of ["mermaid.md", "math.md"]) {
      ctx.log(`${file}: the first load of its link`);
      await page.goto(`${provider.link}markdown/${file}`);
      results.push(check(ctx, `${file}, first load`, await watched(inTheFrame(page))));

      await page.goto(provider.link);
      await h1Is(page, "agent-tunnel fixture");
      const tapped = await now(page);
      await tapTo(page, `markdown/${file}`);
      results.push(check(ctx, `${file}, a tap`, await watched(inTheFrame(page)), tapped));

      // The file's own tab: the recorder is set before its page loads.
      const url = await inFrame<string>(page, "win.location.href");
      // Not `window.open`: the tap that would allow it may be too long ago on a slow machine.
      const tab = await chrome.newPage();
      await tab.front();
      await prepare(tab, 4);
      await tab.navigate(url);
      results.push(check(ctx, `${file}, its own tab`, await watched(inTheFrame(tab))));
      await floatingStatus(tab, "over a file in its own tab");
      await tab.send("Page.close");
      await page.front();
    }

    ctx.log("from Raw to Rendered");
    await page.goto(`${provider.link}markdown/mermaid.md#~raw`);
    await until("it shows as text", () =>
      inFrame<boolean>(page, `doc.querySelector('agent-tunnel-md')?.shadowRoot?.querySelector('.md-raw')?.hidden === false`),
    );
    const asked = await now(page);
    await inFrame(page, `doc.querySelector('agent-tunnel-md').shadowRoot.querySelector('.md-switch button').click()`);
    results.push(check(ctx, "from Raw", await watched(inTheFrame(page)), asked));

    for (const { what, got, want } of results) assertEqual(got, want, `${what}: it is seen as it stays`);

    // Within the limit on any machine: no slow start explains a failure here.
    ctx.log("at full speed");
    await page.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    for (const file of ["mermaid.md", "math.md"]) {
      // A tap: only the file's own time counts, not the shell's.
      await page.goto(provider.link);
      await h1Is(page, "agent-tunnel fixture");
      const tapped = await now(page);
      await tapTo(page, `markdown/${file}`);
      const seen = await watched(inTheFrame(page));
      const waited = seen[0]!.ms - tapped;
      assert(waited < LIMIT_MS, `${file} is seen within the limit (${waited} ms)`);
      const { got, want } = check(ctx, `${file}, full speed`, seen, tapped);
      assertEqual(got, want, `${file}: it is seen as it stays`);
    }

    ctx.log("a diagram that never finishes does not keep the file back");
    await page.goto(provider.link);
    await h1Is(page, "agent-tunnel fixture");
    await inFrame(page, "void (win.HTMLImageElement.prototype.decode = () => new win.Promise(() => {}))");
    const from = await page.evaluate<number>("performance.now()");
    await tapTo(page, "markdown/mermaid.md");
    const seen = await watched(inTheFrame(page));
    const waited = Math.round(seen[0]!.ms - from);
    ctx.log(`first seen after ${waited} ms`);
    assert(waited > 4000 && waited < 15_000, `it shows at the limit (after ${waited} ms)`);
    assertEqual(Math.max(...seen.map((frame) => frame.diagrams)), 0, "a diagram still to come shows no source");

    ctx.log("a renderer that is still loading: a sign, then the source at the limit");
    await page.send("Network.enable");
    await page.send("Network.setCacheDisabled", { cacheDisabled: true });
    await page.send("Fetch.enable", { patterns: [{ urlPattern: "*/_agent-tunnel/markdown.js" }] });
    await page.goto(provider.link);
    await h1Is(page, "agent-tunnel fixture");
    await inFrame(page, "void win.location.assign(new URL('markdown/math.md', win.location.href))");
    const own = () =>
      inFrame<{ source: string; sign: string; ms: number } | null>(
        page,
        `((pre, sign) => pre && sign && { source: win.getComputedStyle(pre).visibility, sign: sign.classList.contains('on') ? 'visible' : 'hidden', ms: win.performance.now() })(doc.getElementById('agent-tunnel-source'), win.top.document.querySelector('#wait'))`,
      );
    // Its own clock starts when the page comes, however late that is.
    await until("the sign shows", async () => (await own())?.sign === "visible", 30_000);
    assertEqual((await own())!.source, "hidden", "and no source yet");
    await until("the source shows", async () => (await own())?.source === "visible", 30_000);
    assert((await own())!.ms > 4500, "at the limit, not before");
    assertEqual((await own())!.sign, "hidden", "and the sign is gone");
    await page.send("Fetch.disable");

    ctx.log("a renderer that does not load: the source at once");
    await page.send("Network.setBlockedURLs", { urls: ["*/_agent-tunnel/markdown.js"] });
    await page.goto(provider.link);
    await h1Is(page, "agent-tunnel fixture");
    await inFrame(page, "void win.location.assign(new URL('markdown/math.md', win.location.href))");
    await until("the source shows", async () => (await own())?.source === "visible", 30_000);
    // By the failed load, not by the limit's own reveal.
    assertEqual(await inFrame(page, "doc.documentElement.className"), "unrendered", "with no wait for the limit");
    assertEqual((await own())!.sign, "hidden", "and no sign");
  },
} satisfies Scenario;
