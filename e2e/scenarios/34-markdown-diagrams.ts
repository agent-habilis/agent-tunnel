import type { Page } from "../lib/chrome";
import type { Scenario } from "../lib/scenario";
import { SAMPLE_SITE } from "../lib/scenario";
import { cpSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { h1Is, inFrame, readBar, tap } from "../lib/viewer";
import { assert, assertEqual, until } from "../lib/wait";

const block = (source: string[]) => "```mermaid\n" + source.join("\n") + "\n```\n";
/** Diagrams that would hold the thread for seconds or minutes, each past a limit. */
const HOSTILE = [
  block(["venn-beta", ...Array.from({ length: 150 }, (_, i) => `set A${i}`)]),
  block(["swimlane-beta LR", ...Array.from({ length: 200 }, (_, i) => `subgraph s${i}\nx${i}-->x0\nend`)]),
  block(["flowchart LR", ...Array.from({ length: 400 }, (_, i) => `a${i % 20}-->b${i % 21}`)]),
  block(["flowchart LR", "a".repeat(11_000)]),
].join("\n");

/** The shadow root of the file on screen: the layer over the page, or the file's own page. */
const ROOT = `(doc.getElementById('agent-tunnel-file') ?? doc.querySelector('agent-tunnel-md:not([data-layer])'))?.shadowRoot`;

type Seen = { images: number; blocks: number; broken: number; stray: number };

/** What is drawn, and what Mermaid left behind in any document of the tab. */
const seen = (page: Page) =>
  inFrame<Seen>(
    page,
    `((root) => ({
      images: [...(root?.querySelectorAll('.md-viewport > img') ?? [])].filter((image) => image.naturalWidth > 0).length,
      blocks: root?.querySelectorAll('code.language-mermaid').length ?? 0,
      broken: [...(root?.querySelectorAll('.md-note') ?? [])].filter((note) => note.textContent.startsWith('This diagram could not be drawn')).length,
      stray: [doc, window.parent.document].flatMap((d) => [...d.querySelectorAll('[id^="md-diagram"], [id^="dmd-diagram"], [id^="imd-diagram"]')]).length,
    }))(${ROOT})`,
  );

export default {
  name: "folder-markdown-diagrams",
  checks: "mermaid blocks draw as images, in place and on the file's own page; a broken one says so and leaves nothing",
  timeoutMs: 120_000,
  async run(ctx) {
    const dir = ctx.folder("site", {});
    cpSync(SAMPLE_SITE, dir, { recursive: true });
    writeFileSync(join(dir, "hostile.md"), HOSTILE);
    const provider = await ctx.provider("provider", ["folder", dir]);
    const chrome = await ctx.chrome("viewer");
    const page = await chrome.page();
    await page.goto(provider.link);
    await h1Is(page, "agent-tunnel fixture");
    await inFrame(
      page,
      `(() => { const a = doc.createElement('a'); a.id = 'md'; a.href = 'markdown/mermaid.md'; a.textContent = 'md'; doc.body.prepend(a) })()`,
    );

    for (const where of ["in place", "on its own page"]) {
      ctx.log(where);
      if (where === "in place") await tap(page, "#md");
      else await inFrame(page, "void win.location.assign(new URL('markdown/mermaid.md', win.location.href))");
      // All but the broken one, and the one in the closed section.
      await until(
        `every diagram draws ${where}`,
        async () => {
          const { images, blocks, broken } = await seen(page);
          return blocks > 0 && broken === 1 && images === blocks - 2;
        },
        40_000,
      );
      const before = await seen(page);
      assertEqual(before.stray, 0, "nothing of Mermaid's is left in a document");
      await inFrame(page, `((root) => { root.querySelector('details').open = true })(${ROOT})`);
      await until("the closed one draws when it opens", async () => (await seen(page)).images === before.images + 1);
      const zoomed = await inFrame<boolean[]>(
        page,
        `((box) => {
          const [zoomIn, , fit] = box.querySelectorAll('.md-zoom > button:not(.md-copy)')
          const image = box.querySelector('img')
          const width = image.getBoundingClientRect().width
          zoomIn.click()
          const grew = image.getBoundingClientRect().width > width * 1.4
          fit.click()
          return [grew, Math.abs(image.getBoundingClientRect().width - width) < 1]
        })(${ROOT}.querySelector('.md-diagram'))`,
      );
      assertEqual(zoomed, [true, true], "a diagram zooms and fits again");
      if (where === "in place") {
        const url = await inFrame<string>(page, `${ROOT}.querySelector('.md-viewport > img').src`);
        await inFrame(page, "win.history.back()");
        await h1Is(page, "agent-tunnel fixture");
        // Another file from here: the one ahead in the history is dropped, and its images with it.
        await inFrame(
          page,
          `(() => { const a = doc.createElement('a'); a.href = 'markdown/code.md'; doc.body.append(a); a.click() })()`,
        );
        await until("the images of a dropped file are freed", () =>
          inFrame<boolean>(page, `win.fetch(${JSON.stringify(url)}).then(() => false, () => true)`),
        );
        await inFrame(page, "win.history.back()");
        await h1Is(page, "agent-tunnel fixture");
      }
    }

    ctx.log("diagrams past the limits");
    await inFrame(
      page,
      "void win.location.assign(new URL('/share/_site/' + location.pathname.split('/')[2] + '/' + win.location.pathname.split('/')[4] + '/', location.origin))",
    );
    await h1Is(page, "agent-tunnel fixture");
    await page.evaluate(
      `(() => { window.__gap = 0; let last = performance.now(); const tick = () => { const now = performance.now(); window.__gap = Math.max(window.__gap, now - last); last = now; requestAnimationFrame(tick) }; requestAnimationFrame(tick) })()`,
    );
    await inFrame(page, `(() => { const a = doc.createElement('a'); a.href = 'hostile.md'; doc.body.append(a); a.click() })()`);
    await until(
      "each says why it is not drawn",
      () => inFrame<boolean>(page, `${ROOT}?.querySelectorAll('.md-note').length === 4`),
      20_000,
    );
    assertEqual((await seen(page)).images, 0, "none of them is drawn");
    const gap = await page.evaluate<number>("Math.round(window.__gap)");
    assert(gap < 1000, `no frame is late by 1 s (worst ${gap})`);
    ctx.log(`worst frame gap: ${gap} ms`);
    assertEqual((await readBar(page))?.state, "connected", "the tunnel stays connected");
  },
} satisfies Scenario;
