import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { LOOK_MS } from "../../web/src/client/utils/reader-look/index.ts";
import type { Scenario } from "../lib/scenario";
import { h1Is, inFrame, shellPath, tap } from "../lib/viewer";
import { assert, assertEqual, until } from "../lib/wait";

const PAGE = `<!doctype html><html><head><meta charset="utf-8"></head><body><h1>Files</h1>
<p><a id="md" href="a.md">a</a></p></body></html>`;
const A = `# First\n\n[second](b.md) [part](#far-away)\n\n${"filler\n\n".repeat(60)}## Far away\n\n${"filler\n\n".repeat(60)}`;

/**
 * In every document: what only Safari has, which is how the renderer knows that
 * it is looked at. In the shell: each frame where an article of the file that
 * the address names is seen before the look at that address is over.
 */
const SAFARI = `(() => {
  window.GestureEvent = class {}
  if (window !== top) return
  window.__early = []
  const tick = () => {
    requestAnimationFrame(tick)
    const moved = window.agentTunnelMovedAt
    const doc = document.querySelector('#site')?.contentDocument
    if (!moved || !doc) return
    // 1 timer's rounding.
    const left = moved + ${LOOK_MS} - performance.now() - 50
    if (left <= 0) return
    for (const host of doc.querySelectorAll('agent-tunnel-md')) {
      const article = host.shadowRoot?.querySelector('.md')
      if (article?.checkVisibility({ visibilityProperty: true }) && article.getBoundingClientRect().height > 0) window.__early.push(Math.round(left))
    }
  }
  requestAnimationFrame(tick)
})()`;

const LAYER = `doc.getElementById('agent-tunnel-file')`;

export default {
  name: "folder-markdown-look",
  checks: "where Safari looks for Reader, a rendered file is unseen until the look is over",
  async run(ctx) {
    const folder = join(ctx.dir, "shared");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "index.html"), PAGE);
    writeFileSync(join(folder, "a.md"), A);
    writeFileSync(join(folder, "b.md"), "# Second\n");
    const provider = await ctx.provider("provider", ["folder", folder]);
    const chrome = await ctx.chrome("viewer");
    const page = await chrome.page();
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: SAFARI });
    await page.goto(provider.link);
    await h1Is(page, "Files");

    const seen = (title: string) =>
      until(`${title} is seen`, () =>
        inFrame<boolean>(
          page,
          `(() => { const a = ${LAYER}?.shadowRoot?.querySelector('.md'); return a?.querySelector('h1')?.textContent === '${title}' && a.checkVisibility({ visibilityProperty: true }) })()`,
        ),
      );
    const scroll = () => inFrame<number>(page, `${LAYER}.scrollTop`);
    const early = async (when: string) =>
      assertEqual(await page.evaluate("window.__early"), [], `nothing is seen before the look is over ${when}`);

    ctx.log("a file opens unseen, and Raw shows at once");
    await tap(page, "#md");
    await until("the file is there, unseen", () => inFrame<boolean>(page, `!!${LAYER}?.shadowRoot?.querySelector('.md h1')`));
    assert(
      await inFrame<boolean>(
        page,
        `(() => { const root = ${LAYER}.shadowRoot; root.querySelectorAll('.md-switch button')[1].click(); return root.querySelector('.md-raw').checkVisibility({ visibilityProperty: true }) })()`,
      ),
      "the source is seen in the same task as the tap on Raw",
    );
    await inFrame(page, `${LAYER}.shadowRoot.querySelectorAll('.md-switch button')[0].click()`);
    await seen("First");
    await early("on opening");

    ctx.log("Back keeps the scroll");
    await inFrame(page, `${LAYER}.scrollTop = 400`);
    await inFrame(page, `${LAYER}.shadowRoot.querySelector('a[href$="/b.md"]').click()`);
    await seen("Second");
    await inFrame(page, "win.history.back()");
    await seen("First");
    assertEqual(await scroll(), 400, "the file keeps its scroll");
    await early("on the way to a file and back");

    ctx.log("a heading link scrolls, and leaves the shell's address");
    const address = await shellPath(page);
    await inFrame(page, `${LAYER}.shadowRoot.querySelector('a[href="#far-away"]').click()`);
    await until("the frame's address takes the heading", () => inFrame<boolean>(page, "win.location.hash === '#far-away'"));
    await until("the file scrolls there", async () => (await scroll()) > 400);
    assertEqual(await page.evaluate("location.pathname + location.hash"), address, "the shell's address has no heading");
  },
} satisfies Scenario;
