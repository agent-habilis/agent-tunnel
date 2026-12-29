import type { Page } from "../lib/chrome";
import type { Scenario } from "../lib/scenario";
import { SAMPLE_SITE } from "../lib/scenario";
import { h1Is, inFrame, tap } from "../lib/viewer";
import { assertEqual, until } from "../lib/wait";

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
    const provider = await ctx.provider("provider", ["folder", SAMPLE_SITE]);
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
        await inFrame(page, "win.history.back()");
        await h1Is(page, "agent-tunnel fixture");
      }
    }
  },
} satisfies Scenario;
