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
    const look = await inFrame<{ background: string; padding: string; font: string; left: number }>(
      page,
      `(() => {
        const pre = doc.getElementById('agent-tunnel-file').shadowRoot.querySelector('.md-raw')
        const style = win.getComputedStyle(pre)
        return { background: style.backgroundColor, padding: style.padding, font: style.fontSize + '/' + style.lineHeight, left: pre.getBoundingClientRect().left }
      })()`,
    );
    assert(look.left >= 20, `the source has the text view's margin (got ${look.left})`);
    assertEqual(
      [look.background, look.padding, look.font],
      ["rgba(0, 0, 0, 0)", "0px", "14px/21px"],
      "plain text on the page, as the text view shows it",
    );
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

    const inView = <T>(expression: string) =>
      inFrame<T>(page, `((md) => md && (${expression}))(doc.querySelector('agent-tunnel-md')?.shadowRoot?.querySelector('.md'))`);
    await own("alerts.md", "Alerts");
    assertEqual(await inView<number>("md.querySelectorAll('.md-alert').length"), 5, "the 5 alerts");
    await own("code.md", "Code");
    assert((await inView<number>("md.querySelectorAll('code .hljs-keyword').length")) > 3, "code has colours");
    assertEqual(await inView<string>("[...md.querySelectorAll('.md-note')].length + ''"), "0", "every part loaded");
    await own("emoji.md", "Emoji");
    assert(
      await inView<boolean>("/\\p{Extended_Pictographic}/u.test(md.textContent) && md.textContent.includes(':not-an-emoji:')"),
      "emoji",
    );
    await own("front-matter.md", "Front matter");
    assertEqual(await inView<string>("md.querySelector('table th').textContent"), "title", "the front matter is a table");
    await own("footnotes.md", "Footnotes");
    await inView("(md.querySelector('sup a[href^=\\'#fn-\\']').click(), true)");
    await until("the address names the note", () => page.evaluate<boolean>("location.hash === '#fn-open'"));
    // A link of the file to its own heading.
    await own("long.md", "A long file");
    await inView("(md.querySelector('a[href=\\'#stop-20\\']').click(), true)");
    await until("a heading link scrolls to its heading", () =>
      inView<boolean>("Math.abs(md.querySelector('#user-content-stop-20').getBoundingClientRect().top) < 100"),
    );
    await own("details.md", "Collapsed sections");
    await inView("(md.querySelector('details').open = true)");
    await Bun.sleep(100);
    await inFrame(page, "void win.location.reload()");
    await until("a reload keeps the open section", () => inView<boolean>("md.querySelector('details').open"));

    ctx.log("a wide screen keeps the text in a centred column");
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
    await own("tables.md", "Tables and text");
    const column = await inView<{ width: number; off: number }>(
      "((r) => ({ width: r.width, off: Math.abs(r.left - (win.innerWidth - r.right)) }))(md.getBoundingClientRect())",
    );
    assert(column.width === 1012 && column.off < 20, `the column is 1012 px, centred (got ${column.width}, off ${column.off})`);

    ctx.log("on a touch screen, what hover shows is there");
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "hover", value: "none" }] });
    await own("code.md", "Code");
    assertEqual(
      await inView<string[]>(
        "[md.querySelector('.md-copy'), md.querySelector('.md-anchor')].map((e) => win.getComputedStyle(e).opacity)",
      ),
      ["1", "1"],
      "the copy button and the heading link show",
    );
    await page.send("Emulation.setEmulatedMedia", { features: [] });
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });

    ctx.log("at a phone's width, wide tables and code scroll by themselves");
    await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 800, deviceScaleFactor: 1, mobile: true });
    for (const [file, title] of [
      ["tables.md", "Tables and text"],
      ["code.md", "Code"],
    ] as const) {
      await own(file, title);
      const widths = await inView<{ page: number; screen: number; scrolls: boolean }>(
        "({ page: doc.documentElement.scrollWidth, screen: win.innerWidth, scrolls: [...md.querySelectorAll('table, pre')].some((e) => e.scrollWidth > e.clientWidth) })",
      );
      assertEqual([widths.page, widths.scrolls], [widths.screen, true], `${file} fits the screen`);
    }
    await page.send("Emulation.clearDeviceMetricsOverride");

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
