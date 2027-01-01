import type { Page } from "../lib/chrome";
import type { Scenario } from "../lib/scenario";
import { SAMPLE_SITE } from "../lib/scenario";
import { h1Is, inFrame, pageIsSeen, tap } from "../lib/viewer";
import { assert, assertEqual, until } from "../lib/wait";

/**
 * In the shell: when the ring's class changes; in each frame where it is seen
 * in full, what it is; and each frame where it is on, and seen, with an article
 * under it. In its fade out the file may show.
 */
const RECORD = `(() => {
  if (window !== top) return
  window.__ring = []
  window.__under = 0
  window.__samples = []
  new MutationObserver((changes) => {
    for (const { target } of changes) if (target.id === 'wait') window.__ring.push({ on: target.classList.contains('on'), ms: target.classList.contains('opening') && target.classList.contains('on') ? window.agentTunnelOpened : performance.now() })
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ['class'] })
  /** The rings of the shell and of the frame, what turns, and how far the middle is from the screen's. */
  const sample = () => {
    const frame = document.querySelector('#site')?.contentDocument
    const layer = frame?.getElementById('agent-tunnel-file')
    const spins = document.getAnimations().filter((a) => a.animationName === 'spin')
    const box = document.querySelector('#wait > span').getBoundingClientRect()
    return {
      rings: [document, frame, layer?.shadowRoot].reduce((all, root) => all + (root?.querySelectorAll('[role=progressbar]').length ?? 0), 0),
      spins: spins.length,
      moves: [...new Set(spins.flatMap((a) => a.effect.getKeyframes().flatMap((k) => Object.keys(k))))].filter((k) => !['offset', 'computedOffset', 'easing', 'composite'].includes(k)),
      started: spins[0]?.startTime ?? null,
      off: Math.max(Math.abs((box.left + box.right) / 2 - innerWidth / 2), Math.abs((box.top + box.bottom) / 2 - innerHeight / 2)),
    }
  }
  const tick = () => {
    requestAnimationFrame(tick)
    const ring = document.querySelector('#wait')
    if (!ring?.classList.contains('on')) return
    const opacity = Number(getComputedStyle(ring).opacity)
    if (opacity === 1) window.__samples.push(sample())
    if (opacity < 0.5) return
    const frame = document.querySelector('#site')?.contentDocument
    const host = frame?.getElementById('agent-tunnel-file') ?? frame?.querySelector('agent-tunnel-md:not([data-layer])')
    const article = host?.shadowRoot?.querySelector('.md-raw:not([hidden])') ?? host?.shadowRoot?.querySelector('.md')
    if (article?.checkVisibility({ visibilityProperty: true }) && article.getBoundingClientRect().height > 0) window.__under++
  }
  requestAnimationFrame(tick)
})()`;

/** How long each ring was on, from its class. */
const onFor = (page: Page) =>
  page.evaluate<number[]>(`window.__ring.reduce((all, change, i, list) =>
    change.on && !list[i + 1]?.on && list[i + 1] ? [...all, Math.round(list[i + 1].ms - change.ms)] : all, [])`);

type Sample = { rings: number; spins: number; moves: string[]; started: number | null; off: number };

/** 300 ms unseen, then 1 s seen, its fade out included: the class goes 150 ms before the end. */
const LEAST_ON_MS = 300 + 1000 - 150 - 20;
/** The ring that opens a share is seen at once, and its fade comes after its second. */
const LEAST_OPEN_MS = 1000 - 20;

export default {
  name: "folder-markdown-ring",
  checks: "1 loading ring, in the middle of the screen, turned by the style sheet, seen for 1 s, and nothing under it",
  timeoutMs: 120_000,
  async run(ctx) {
    const provider = await ctx.provider("provider", ["folder", SAMPLE_SITE]);
    const chrome = await ctx.chrome("viewer");
    const page = await chrome.page();
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: RECORD });
    await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 780, deviceScaleFactor: 2, mobile: true });
    await page.send("Network.enable");
    await page.send("Network.setCacheDisabled", { cacheDisabled: true });
    const hold = () => page.send("Fetch.enable", { patterns: [{ urlPattern: "*/_agent-tunnel/markdown.js" }] });

    /** The ring of a plain page, which its page ends at once, is not of this scenario. */
    const fresh = () => page.evaluate("void Object.assign(window, { __ring: [], __samples: [] })");
    /** Until the ring is seen, and a little more. */
    const seen = async () => {
      await until("the ring shows", () => page.evaluate<boolean>("window.__samples.length > 0"));
      await Bun.sleep(250);
    };
    /** Every frame the ring was seen in. */
    const check = async (what: string) => {
      const samples = await page.evaluate<Sample[]>("window.__samples");
      const of = (read: (sample: Sample) => unknown) => [...new Set(samples.map((sample) => JSON.stringify(read(sample))))];
      assertEqual(
        of((s) => [s.rings, s.spins, s.moves]),
        ['[1,1,["transform"]]'],
        `${what}: 1 ring, turned by transform alone`,
      );
      // A new animation has no start time for its first frames. One of the page's first frame can start just before 0.
      const starts = new Set(samples.map((s) => s.started).filter((ms) => ms !== null));
      assertEqual(starts.size, 1, `${what}: never restarted`);
      assert(
        samples.every((s) => s.off <= 1),
        `${what}: in the middle of the screen (${of((s) => s.off)})`,
      );
    };
    const gone = async (what: string, shows = ".md h1", least = LEAST_ON_MS) => {
      await until("the file shows", () =>
        inFrame<boolean>(
          page,
          `!!(doc.getElementById('agent-tunnel-file') ?? doc.querySelector('agent-tunnel-md'))?.shadowRoot?.querySelector('${shows}')?.checkVisibility({ visibilityProperty: true })`,
        ),
      );
      await until("the ring goes", () => page.evaluate<boolean>("!document.querySelector('#wait').classList.contains('on')"));
      const times = await onFor(page);
      // Off again before it was seen is as good; 1 was seen.
      assert(
        times.every((ms) => ms < 300 || ms >= least),
        `${what}: never seen, or for its second (on for ${times} ms)`,
      );
      assert(
        times.some((ms) => ms >= least),
        `${what}: seen for 1 s (on for ${times} ms)`,
      );
      await check(what);
      assertEqual(await page.evaluate("window.__under"), 0, `${what}: nothing shows under it`);
    };

    ctx.log("the first load of a file's link");
    await hold();
    await page.goto(`${provider.link}markdown/math.md`);
    await seen();
    await page.send("Fetch.disable");
    await gone("the first load", undefined, LEAST_OPEN_MS);

    ctx.log("a file that opens as text");
    // Away first: a new hash alone loads nothing.
    await page.goto(provider.link);
    await h1Is(page, "agent-tunnel fixture");
    await pageIsSeen(page);
    await hold();
    await page.goto(`${provider.link}markdown/math.md#~raw`);
    await seen();
    await page.send("Fetch.disable");
    await gone("as text", ".md-raw:not([hidden])", LEAST_OPEN_MS);

    ctx.log("a layer over a page that is scrolled");
    await page.goto(provider.link);
    await h1Is(page, "agent-tunnel fixture");
    await pageIsSeen(page);
    await fresh();
    await inFrame(
      page,
      "(() => { doc.body.style.height = '3000px'; const a = doc.createElement('a'); a.id = 'to'; a.href = 'markdown/math.md'; a.textContent = 'to'; a.style.cssText = 'position:absolute;top:1500px'; doc.body.append(a); a.scrollIntoView() })()",
    );
    await hold();
    await tap(page, "#to");
    await seen();
    await page.send("Fetch.disable");
    await gone("a layer");

    ctx.log("a plain file: no ring that is seen, or 1 seen for its second");
    await inFrame(page, "win.history.back()");
    await until("the layer goes", () => inFrame<boolean>(page, "!doc.getElementById('agent-tunnel-file')"));
    await page.send("Network.setCacheDisabled", { cacheDisabled: false });
    await fresh();
    await inFrame(page, "(() => { const a = doc.getElementById('to'); a.href = 'markdown/footnotes.md'; a.click() })()");
    await until("the file shows", () =>
      inFrame<boolean>(
        page,
        `!!doc.getElementById('agent-tunnel-file')?.shadowRoot?.querySelector('.md')?.checkVisibility({ visibilityProperty: true })`,
      ),
    );
    await until("no ring is on", () => page.evaluate<boolean>("!document.querySelector('#wait.on')"));
    const times = await onFor(page);
    assert(
      times.every((ms) => ms < 300 || ms >= LEAST_ON_MS),
      `never seen, or for its second (on for ${times} ms)`,
    );

    ctx.log("a page that never ends its ring");
    await page.goto(provider.link);
    await h1Is(page, "agent-tunnel fixture");
    await pageIsSeen(page);
    // As a renderer from before the ring was the shell's.
    await page.evaluate("void (window.agentTunnelWait.done = () => Promise.resolve())");
    await page.send("Network.setCacheDisabled", { cacheDisabled: true });
    await hold();
    await inFrame(page, "void win.location.assign(new URL('markdown/footnotes.md', win.location.href))");
    await until("the ring is on", () => page.evaluate<boolean>("!!document.querySelector('#wait.on')"));
    await page.send("Fetch.disable");
    await until("the file shows", () =>
      inFrame<boolean>(
        page,
        `!!doc.querySelector('agent-tunnel-md')?.shadowRoot?.querySelector('.md')?.checkVisibility({ visibilityProperty: true })`,
      ),
    );
    assert(await page.evaluate<boolean>("!!document.querySelector('#wait.on')"), "the ring is still on over it");
    await until("the shell ends it", () => page.evaluate<boolean>("!document.querySelector('#wait.on')"), 15_000);
  },
} satisfies Scenario;
