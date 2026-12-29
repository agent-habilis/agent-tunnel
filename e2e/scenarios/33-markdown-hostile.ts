import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Scenario } from "../lib/scenario";
import { barSays, h1Is, inFrame, readBar, tap } from "../lib/viewer";
import { assert, assertEqual, until } from "../lib/wait";

/** 64,000 characters that the parser works on for longer than its limit. */
const HOSTILE = "*a".repeat(32_000);

/** What the file looks like now: in the layer over the page, or in the frame's own page. */
const VIEW = `((host) => host?.shadowRoot && {
  raw: !host.shadowRoot.querySelector('.md-raw').hidden,
  note: host.shadowRoot.querySelector('.md-note')?.textContent ?? null,
  off: host.shadowRoot.querySelector('.md-switch button').disabled,
})(doc.querySelector('agent-tunnel-md'))`;
type View = { raw: boolean; note: string | null; off: boolean } | null;
const GAVE_UP = { raw: true, note: "This file takes too long to render. It shows as text.", off: true };

export default {
  name: "folder-markdown-hostile",
  checks: "a file the parser cannot finish shows as text after its limit, and stops neither the page nor the tunnel",
  async run(ctx) {
    const dir = ctx.folder("site", { "index.html": '<!doctype html><h1>Home</h1><a id="md" href="hostile.md">file</a>' });
    writeFileSync(join(dir, "hostile.md"), HOSTILE);
    const provider = await ctx.provider("provider", ["folder", dir]);
    const chrome = await ctx.chrome("viewer");
    const page = await chrome.page();
    await page.goto(provider.link);
    await h1Is(page, "Home");

    // The longest time between 2 frames: the shell's thread is the frame's too.
    // And the workers of the shell, which parse a file shown in place.
    await page.evaluate(`(() => {
      window.__workers = 0
      const Real = Worker
      window.Worker = class extends Real {
        constructor(...args) { super(...args); window.__workers++ }
        terminate() { window.__workers--; super.terminate() }
      }
      let last = performance.now()
      const tick = () => {
        const now = performance.now()
        window.__gap = Math.max(window.__gap ?? 0, now - last)
        last = now
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })()`);
    const gap = () => page.evaluate<number>("(() => { const gap = window.__gap; window.__gap = 0; return Math.round(gap) })()");
    const workers = () => page.evaluate<number>("window.__workers");

    ctx.log("Back during the parse, in place");
    await gap();
    await tap(page, "#md");
    await until("the parser runs", async () => (await workers()) === 1);
    await Bun.sleep(1000);
    const from = Date.now();
    await inFrame(page, "win.history.back()");
    await until("the parser is ended", async () => (await workers()) === 0, 1000);
    assert(Date.now() - from < 1000, "Back ends the parser at once");

    ctx.log("the whole limit, in place");
    await inFrame(page, "win.history.forward()");
    await until("the parser runs again", async () => (await workers()) === 1);
    assertEqual(await inFrame<View>(page, VIEW).then((view) => view?.note ?? null), null, "the page stays while it parses");
    await until("it shows as text", async () => (await inFrame<View>(page, VIEW))?.note != null, 15_000);
    assertEqual(await inFrame<View>(page, VIEW), GAVE_UP, "raw, with the note, and Rendered off");
    assertEqual(await workers(), 0, "no parser is left");
    const inPlace = await gap();
    assert(inPlace < 200, `no frame is late by 200 ms while it parses in place (worst ${inPlace})`);
    assertEqual((await readBar(page))?.state, "connected", "the tunnel stays connected");
    await inFrame(page, "win.history.back()");
    await h1Is(page, "Home");

    ctx.log("the file's own page");
    await gap();
    await inFrame(page, "void win.location.assign(new URL('hostile.md', win.location.href))");
    await until("the source shows while it parses", () =>
      inFrame<boolean>(
        page,
        `((pre) => !!pre && win.getComputedStyle(pre).visibility === 'visible')(doc.querySelector('pre#agent-tunnel-source'))`,
      ),
    );
    await until("it shows as text", async () => (await inFrame<View>(page, VIEW))?.note != null, 15_000);
    assertEqual(await inFrame<View>(page, VIEW), GAVE_UP, "raw, with the note, and Rendered off");
    const own = await gap();
    assert(own < 200, `no frame is late by 200 ms while it parses on its own page (worst ${own})`);
    await barSays(page, "connected");
    ctx.log(`worst frame gap: ${inPlace} ms in place, ${own} ms on its own page`);
    await inFrame(page, "win.history.back()");
    await h1Is(page, "Home");
  },
} satisfies Scenario;
