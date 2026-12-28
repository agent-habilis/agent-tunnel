import type { Scenario } from "../lib/scenario";
import { SAMPLE_SITE } from "../lib/scenario";
import { h1Is, inFrame, shellPath, tap } from "../lib/viewer";
import { assert, assertEqual, until } from "../lib/wait";

/** What the Markdown view in place shows, or `null` while it has not rendered. */
const LAYER = `(() => {
  const root = doc.getElementById('agent-tunnel-file')?.shadowRoot
  if (!root?.querySelector('.md-switch')) return null
  const md = root.querySelector('.md')
  return {
    title: md?.querySelector('h1')?.textContent ?? '',
    rendered: !!md && !md.hidden,
    raw: !root.querySelector('.md-raw').hidden,
    rows: md?.querySelectorAll('tbody tr').length ?? 0,
    background: win.getComputedStyle(doc.getElementById('agent-tunnel-file')).backgroundColor,
  }
})()`;
type Layer = { title: string; rendered: boolean; raw: boolean; rows: number; background: string };

const shows = (title: string) => `(() => { const seen = ${LAYER}; return seen?.title === '${title}' ? seen : null })()`;
const press = (selector: string) =>
  `doc.getElementById('agent-tunnel-file').shadowRoot.querySelector(${JSON.stringify(selector)}).click()`;

export default {
  name: "folder-markdown",
  checks: "a Markdown file shows rendered, in place and as its own page, with a raw view; its HTML runs nothing",
  async run(ctx) {
    const provider = await ctx.provider("provider", ["folder", SAMPLE_SITE]);
    const chrome = await ctx.chrome("viewer");
    const page = await chrome.page();
    await page.goto(provider.link);
    await h1Is(page, "agent-tunnel fixture");

    // A link of a page of the site: the file shows over it.
    await inFrame(
      page,
      `(() => { const a = doc.createElement('a'); a.id = 'md'; a.href = 'markdown/all-features.md'; a.textContent = 'md'; doc.body.prepend(a) })()`,
    );
    await tap(page, "#md");
    const layer = await until("the file shows rendered, in place", () => inFrame<Layer | null>(page, shows("All features")));
    assert(layer.rendered && !layer.raw, "rendered is the default");
    assert(layer.rows >= 13, `the table has its rows (got ${layer.rows})`);
    assertEqual(layer.background, "rgb(0, 0, 0)", "on agent-tunnel's black");
    assert((await shellPath(page)).endsWith("/markdown/all-features.md"), "at the file's address");

    await inFrame(page, press(".md-switch button:nth-child(2)"));
    await until("the address says raw", () => page.evaluate<boolean>("location.hash === '#~raw'"));
    const raw = await inFrame<Layer>(page, LAYER);
    assert(raw.raw && !raw.rendered, "the raw view shows the source");
    await inFrame(page, press(".md-switch button:nth-child(1)"));
    await until("the address drops it", () => page.evaluate<boolean>("location.hash === ''"));

    // A link of the file to another: in place too, and Back returns.
    await inFrame(page, press('a[href$="/tables.md"]'));
    await until("the linked file shows in place", () => inFrame<Layer | null>(page, shows("Tables and text")));
    await inFrame(page, "win.history.back()");
    await until("Back shows the first file", () => inFrame<Layer | null>(page, shows("All features")));
    await inFrame(page, "win.history.back()");
    await until("Back closes it", () => inFrame<boolean>(page, `!doc.getElementById('agent-tunnel-file')`));

    // The file's own page: a load of its address in the frame.
    const own = async (file: string, title: string) => {
      await inFrame(
        page,
        `void win.location.assign(new URL('/share/_site/' + location.pathname.split('/')[2] + '/' + win.location.pathname.split('/')[4] + '/markdown/${file}', location.origin))`,
      );
      await until(`${file} shows rendered on its own page`, () =>
        inFrame<boolean>(
          page,
          `doc.querySelector('agent-tunnel-md')?.shadowRoot?.querySelector('.md h1')?.textContent === '${title}'`,
        ),
      );
    };
    await own("links.md", "Links and images");
    await until("its relative image loads", () =>
      inFrame<boolean>(
        page,
        `[...doc.querySelector('agent-tunnel-md').shadowRoot.querySelectorAll('img')].every((i) => i.complete && i.naturalWidth > 0)`,
      ),
    );

    await own("unsafe.md", "Unsafe content");
    await Bun.sleep(500);
    const unsafe = await inFrame<{ ran: string; left: number; ids: string[] }>(
      page,
      `(() => {
        const root = doc.querySelector('agent-tunnel-md').shadowRoot
        return {
          ran: String(win.__unsafe),
          left: root.querySelectorAll('.md :is(script, iframe, form, svg, style, button, [onerror], [onload], [style]), .md a[href^="javascript:" i]').length,
          ids: [...root.querySelectorAll('.md [id]')].map((e) => e.id).filter((id) => !id.startsWith('user-content-')),
        }
      })()`,
    );
    assertEqual([unsafe.ran, unsafe.left, unsafe.ids], ["undefined", 0, []], "nothing of the file ran or was kept");
  },
} satisfies Scenario;
