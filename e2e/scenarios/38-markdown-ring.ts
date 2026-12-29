import type { Page } from "../lib/chrome";
import type { Scenario } from "../lib/scenario";
import { SAMPLE_SITE } from "../lib/scenario";
import { h1Is, inFrame, tap } from "../lib/viewer";
import { assert, assertEqual, until } from "../lib/wait";

/**
 * In the shell: when the ring's class changes, and each frame where the ring is
 * seen with an article under it.
 */
const RECORD = `(() => {
  if (window !== top) return
  window.__ring = []
  window.__under = 0
  new MutationObserver((changes) => {
    for (const { target } of changes) if (target.id === 'wait') window.__ring.push({ on: target.classList.contains('on'), ms: performance.now() })
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ['class'] })
  const tick = () => {
    requestAnimationFrame(tick)
    const ring = document.querySelector('#wait')
    if (!ring || Number(getComputedStyle(ring).opacity) < 0.5) return
    const frame = document.querySelector('#site')?.contentDocument
    const host = frame?.getElementById('agent-tunnel-file') ?? frame?.querySelector('agent-tunnel-md:not([data-layer])')
    const article = host?.shadowRoot?.querySelector('.md-raw:not([hidden])') ?? host?.shadowRoot?.querySelector('.md')
    if (article?.checkVisibility({ visibilityProperty: true }) && article.getBoundingClientRect().height > 0) window.__under++
  }
  requestAnimationFrame(tick)
})()`;

type Ring = { rings: number; spins: number; moves: string[]; started: number; off: [number, number] };

/** The rings of the shell and of the frame, what turns, and how far the middle is from the screen's. */
const ringNow = (page: Page) =>
  page.evaluate<Ring>(`(() => {
    const frame = document.querySelector('#site').contentDocument
    const layer = frame.getElementById('agent-tunnel-file')
    const spins = document.getAnimations().filter((a) => a.animationName === 'spin')
    const box = document.querySelector('#wait > span').getBoundingClientRect()
    return {
      rings: [document, frame, layer?.shadowRoot].reduce((all, root) => all + (root?.querySelectorAll('[role=progressbar]').length ?? 0), 0),
      spins: spins.length,
      moves: [...new Set(spins.flatMap((a) => a.effect.getKeyframes().flatMap((k) => Object.keys(k))))].filter((k) => !['offset', 'computedOffset', 'easing', 'composite'].includes(k)),
      started: spins[0]?.startTime ?? -1,
      off: [Math.abs((box.left + box.right) / 2 - innerWidth / 2), Math.abs((box.top + box.bottom) / 2 - innerHeight / 2)],
    }
  })()`);

// The class too: before the style sheet is in, all is opaque.
const shown = (page: Page) =>
  until("the ring shows", () =>
    page.evaluate<boolean>(
      "!!document.querySelector('#wait.on') && getComputedStyle(document.querySelector('#wait')).opacity === '1'",
    ),
  );

/** How long each ring was on, from its class. */
const onFor = (page: Page) =>
  page.evaluate<number[]>(`window.__ring.reduce((all, change, i, list) =>
    change.on && !list[i + 1]?.on && list[i + 1] ? [...all, Math.round(list[i + 1].ms - change.ms)] : all, [])`);

/** 300 ms unseen, then 1 s seen, its fade out included: the class goes 150 ms before the end. */
const LEAST_ON_MS = 300 + 1000 - 150 - 20;

/** A ring that was started is off again before it could be seen. */
async function noRing(page: Page) {
  await until("the file shows", () =>
    inFrame<boolean>(page, `!!doc.getElementById('agent-tunnel-file')?.shadowRoot?.querySelector('.md h1')`),
  );
  await Bun.sleep(500);
  const times = await page.evaluate<number[]>(
    "window.__ring.filter((change) => change.on).length ? window.__ring.map((change) => Math.round(change.ms - window.__ring[0].ms)) : []",
  );
  assert(
    times.every((ms) => ms < 300),
    `no ring is seen for a fast file (${times})`,
  );
}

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

    const check = async (what: string) => {
      await shown(page);
      const first = await ringNow(page);
      await Bun.sleep(250);
      const later = await ringNow(page);
      assertEqual([first.rings, first.spins, first.moves], [1, 1, ["transform"]], `${what}: 1 ring, turned by transform alone`);
      assertEqual(later.started, first.started, `${what}: never restarted`);
      assert(Math.max(...first.off) <= 1, `${what}: in the middle of the screen (${first.off})`);
    };
    const gone = async (what: string, shows = ".md h1") => {
      await until("the file shows", () =>
        inFrame<boolean>(
          page,
          `!!(doc.getElementById('agent-tunnel-file') ?? doc.querySelector('agent-tunnel-md'))?.shadowRoot?.querySelector('${shows}')?.checkVisibility({ visibilityProperty: true })`,
        ),
      );
      await until("the ring goes", () => page.evaluate<boolean>("!document.querySelector('#wait').classList.contains('on')"));
      const times = await onFor(page);
      assert(times.length > 0 && times.every((ms) => ms >= LEAST_ON_MS), `${what}: seen for 1 s (on for ${times} ms)`);
      assertEqual(await page.evaluate("window.__under"), 0, `${what}: nothing shows under it`);
    };

    ctx.log("the first load of a file's link");
    await hold();
    await page.goto(`${provider.link}markdown/math.md`);
    await check("the first load");
    await page.send("Fetch.disable");
    await gone("the first load");

    ctx.log("a file that opens as text");
    // Away first: a new hash alone loads nothing.
    await page.goto(provider.link);
    await h1Is(page, "agent-tunnel fixture");
    await hold();
    await page.goto(`${provider.link}markdown/math.md#~raw`);
    await check("as text");
    await page.send("Fetch.disable");
    await gone("as text", ".md-raw:not([hidden])");

    ctx.log("a layer over a page that is scrolled");
    await page.goto(provider.link);
    await h1Is(page, "agent-tunnel fixture");
    await inFrame(
      page,
      "(() => { doc.body.style.height = '3000px'; const a = doc.createElement('a'); a.id = 'to'; a.href = 'markdown/math.md'; a.textContent = 'to'; a.style.cssText = 'position:absolute;top:1500px'; doc.body.append(a); a.scrollIntoView() })()",
    );
    await hold();
    await tap(page, "#to");
    await check("a layer");
    await page.send("Fetch.disable");
    await gone("a layer");

    ctx.log("a file that is soon there has none");
    await inFrame(page, "win.history.back()");
    await until("the layer goes", () => inFrame<boolean>(page, "!doc.getElementById('agent-tunnel-file')"));
    await page.send("Network.setCacheDisabled", { cacheDisabled: false });
    await page.evaluate("void (window.__ring = [])");
    await inFrame(page, "doc.getElementById('to').click()");
    await noRing(page);
  },
} satisfies Scenario;
