import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { PARSE_LIMIT_MS } from "../../web/src/client/utils/markdown/parse-apart/index.ts";
import type { Scenario } from "../lib/scenario";
import { barSays, h1Is, inFrame, readBar, tap } from "../lib/viewer";
import { assert, assertEqual, until } from "../lib/wait";

/** 128,000 characters that the parser works on for longer than its limit, also on a fast machine. */
const HOSTILE = "*a".repeat(64_000);
/** A definition used often: 64 KiB that would be hundreds of MiB of HTML. */
const used = (definition: string) => `${definition}${"a".repeat(32_000)}\n\n${"[x]".repeat(11_000)}`;
/** Files the parser answers at once, and whether the page draws them. */
const AT_ONCE: Record<string, { text: string; drawn: boolean }> = {
  title: { text: used('[x]: /u "'), drawn: false },
  address: { text: used("> [x]: /"), drawn: false },
  // A line of `>` this far in goes on with a title.
  quoted: { text: `[x]: /u "a\n     >\n${"a".repeat(32_000)}"\n\n${"[x]".repeat(11_000)}`, drawn: false },
  // `<!x` is a comment to the next `>`: the `</div>` in it closes nothing.
  // 512 KiB: a longer file shows raw until it is asked for.
  comment: { text: "<div><!x </div>\n".repeat(32_000), drawn: false },
  // A `/` closes no `div`, and an end tag closes its own name only.
  slash: { text: "<div/>\n".repeat(120), drawn: false },
  stray: { text: "<div></x>\n".repeat(120), drawn: false },
  // An `a` does not nest, ended or not.
  anchors: { text: "# Anchors\n\n" + '<a name="s">\n'.repeat(120), drawn: true },
};

/** What the file looks like now: in the layer over the page, or in the frame's own page. */
const VIEW = `((host) => host?.shadowRoot && {
  raw: !host.shadowRoot.querySelector('.md-raw').hidden,
  note: host.shadowRoot.querySelector('.md-note')?.textContent ?? null,
  off: host.shadowRoot.querySelector('.md-switch button').disabled,
  drawn: !!host.shadowRoot.querySelector('article'),
})(doc.getElementById('agent-tunnel-file') ?? doc.querySelector('agent-tunnel-md:not([data-layer])'))`;
type View = { raw: boolean; note: string | null; off: boolean } | null;
const GAVE_UP = { raw: true, note: "This file takes too long to render. It shows as text.", off: true };
/** The parser was stopped at its limit: the reader may give it longer. */
const SLOW = { raw: true, note: `${GAVE_UP.note} Press Rendered to give it longer.`, off: false };

/**
 * For a miss: every file on the page, covered or not, the shell's ring, and how each parse of
 * the shell's workers ended. Those are the parses of files shown in place: a file's own page
 * parses in the frame.
 */
const STATE = `(() => {
  const doc = document.querySelector('#site')?.contentDocument
  return JSON.stringify({
    ring: document.querySelector('#wait')?.className,
    // No list of them: the shell was loaded again since it was watched.
    workers: window.__workers ?? 'the shell was loaded again',
    parses: (window.__parses ?? []).map(({ born, answered, failed, lasted }) =>
      lasted === null ? 'running for ' + Math.round(performance.now() - born) + ' ms'
      : (failed ? 'failed' : answered ? 'finished' : lasted > ${PARSE_LIMIT_MS} - 50 ? 'limit' : 'cancelled') + ' after ' + Math.round(lasted) + ' ms'),
    files: [...(doc?.querySelectorAll('agent-tunnel-md') ?? [])].map((host) => ({
      layer: host.hasAttribute('data-layer'),
      covered: host.hasAttribute('data-hidden'),
      note: host.shadowRoot?.querySelector('.md-note')?.textContent ?? null,
      rawHidden: host.shadowRoot?.querySelector('.md-raw')?.hidden ?? null,
      renderedOff: host.shadowRoot?.querySelector('.md-switch button')?.disabled ?? null,
      article: !!host.shadowRoot?.querySelector('article'),
    })),
  })
})()`;

export default {
  name: "folder-markdown-hostile",
  checks: "a file the parser cannot finish shows as text after its limit, and stops neither the page nor the tunnel",
  async run(ctx) {
    const dir = ctx.folder("site", { "index.html": '<!doctype html><h1>Home</h1><a id="md" href="hostile.md">file</a>' });
    writeFileSync(join(dir, "hostile.md"), HOSTILE);
    for (const [name, { text }] of Object.entries(AT_ONCE)) writeFileSync(join(dir, `${name}.md`), text);
    const provider = await ctx.provider("provider", ["folder", dir]);
    const chrome = await ctx.chrome("viewer");
    const page = await chrome.page();
    await page.goto(provider.link);
    await h1Is(page, "Home");

    // The longest time between 2 frames: the shell's thread is the frame's too.
    // And the workers of the shell, which parse a file shown in place.
    await page.evaluate(`(() => {
      window.__workers = 0
      window.__parses = []
      const Real = Worker
      window.Worker = class extends Real {
        constructor(...args) {
          super(...args)
          window.__workers++
          const parse = this.parse = { born: performance.now(), answered: false, failed: false, lasted: null }
          window.__parses.push(parse)
          this.addEventListener('message', () => (parse.answered = true))
          this.addEventListener('error', () => (parse.failed = true))
        }
        terminate() {
          window.__workers--
          this.parse.lasted ??= performance.now() - this.parse.born
          super.terminate()
        }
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
    /** A page that does not answer must cost little, and the first error must stay. */
    const state = () =>
      Promise.race([
        page.evaluate<string>(STATE),
        Bun.sleep(5000).then(() => {
          throw new Error("no reply in 5000ms");
        }),
      ]).catch((error: unknown) => `no state: ${(error as Error).message}`);
    const showsAsText = () =>
      until("it shows as text", async () => (await inFrame<View>(page, VIEW))?.note != null, 15_000).catch(
        async (error: unknown) => {
          throw new Error(`${(error as Error).message}; ${await state()}`, { cause: error });
        },
      );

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
    await showsAsText();
    assertEqual(
      await inFrame<View>(page, VIEW).then((view) => view && { raw: view.raw, note: view.note, off: view.off }),
      SLOW,
      "raw, with the note, and Rendered on for a longer try",
    );
    assertEqual(await workers(), 0, "no parser is left");
    const inPlace = await gap();
    assert(inPlace < 200, `no frame is late by 200 ms while it parses in place (worst ${inPlace})`);
    assertEqual((await readBar(page))?.state, "connected", "the tunnel stays connected");
    await inFrame(page, "win.history.back()");
    await h1Is(page, "Home");

    ctx.log("files that are heavy, though the parser is not slow");
    for (const [name, { drawn }] of Object.entries(AT_ONCE)) {
      await gap();
      await inFrame(page, `(() => { const a = doc.createElement('a'); a.href = '${name}.md'; doc.body.append(a); a.click() })()`);
      const settled = async () => {
        const view = await inFrame<View & { drawn: boolean }>(page, VIEW);
        return view != null && (view.note != null || view.drawn);
      };
      await until(`${name} shows`, settled, 15_000);
      await Bun.sleep(200);
      const { drawn: _, ...view } = (await inFrame<View & { drawn: boolean }>(page, VIEW))!;
      assertEqual(view, drawn ? { raw: false, note: null, off: false } : GAVE_UP, `how ${name} shows`);
      const worst = await gap();
      // For `comment`, CI showed 213 and 310 ms in 2 of 16 runs, and a Mac 30 to 44 ms.
      assert(worst < 500, `no frame is late by 500 ms for ${name} (worst ${worst})`);
      await inFrame(page, "win.history.back()");
      await until(`${name} closes`, async () => (await inFrame<View>(page, VIEW)) == null);
    }
    assertEqual((await readBar(page))?.state, "connected", "the tunnel stays connected");

    ctx.log("the file's own page");
    await gap();
    await inFrame(page, "void win.location.assign(new URL('hostile.md', win.location.href))");
    await until("it is waited for, with a sign", () =>
      inFrame<boolean>(
        page,
        `((host, sign) => !!host && !!sign && sign.classList.contains('on') && win.getComputedStyle(host.shadowRoot.querySelector('.md-page')).visibility === 'hidden')(doc.querySelector('agent-tunnel-md'), win.top.document.querySelector('#wait'))`,
      ),
    );
    await showsAsText();
    assertEqual(
      await inFrame<View>(page, VIEW).then((view) => view && { raw: view.raw, note: view.note, off: view.off }),
      SLOW,
      "raw, with the note, and Rendered on for a longer try",
    );
    const own = await gap();
    assert(own < 200, `no frame is late by 200 ms while it parses on its own page (worst ${own})`);
    await barSays(page, "connected");
    ctx.log(`worst frame gap: ${inPlace} ms in place, ${own} ms on its own page`);
    await inFrame(page, "win.history.back()");
    await h1Is(page, "Home");
  },
} satisfies Scenario;
