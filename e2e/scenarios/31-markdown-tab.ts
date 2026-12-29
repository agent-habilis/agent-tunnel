import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Page } from "../lib/chrome";
import type { Scenario } from "../lib/scenario";
import { h1Is, inFrame, tap } from "../lib/viewer";
import { assert, assertEqual, until } from "../lib/wait";

const PAGE = `<!doctype html><html><head><meta charset="utf-8"></head><body><h1>Files</h1>
<p><a id="docs" href="docs/">docs</a></p></body></html>`;

const A = `# First\n\n[second](b.md) [part](#far-away)\n\n![dot](dot.svg)\n\n${"filler\n\n".repeat(60)}## Far away\n\nend\n\n${"filler\n\n".repeat(60)}`;
const DOT = `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="red"/></svg>`;

/** The rendered tab: its heading, whether the raw view shows, and what it has of the renderer's page. */
const view = <T>(tab: Page, expression: string) =>
  tab.evaluate<T>(`((root) => root && (${expression}))(document.querySelector('agent-tunnel-md')?.shadowRoot)`);
const shows = (tab: Page, title: string) =>
  until(`the tab renders ${title}`, () => view<boolean>(tab, `root.querySelector('.md h1')?.textContent === '${title}'`));

export default {
  name: "folder-markdown-tab",
  checks: "a Markdown file opened from a listing in a tab of its own shows rendered, and its links stay rendered",
  async run(ctx) {
    const dir = ctx.folder("site", { "index.html": PAGE });
    mkdirSync(join(dir, "docs"));
    for (const [name, text] of Object.entries({ "a.md": A, "b.md": "# Second\n", "dot.svg": DOT, "n.txt": "plain\n" })) {
      writeFileSync(join(dir, "docs", name), text);
    }
    const provider = await ctx.provider("provider", ["folder", dir]);
    const chrome = await ctx.chrome("viewer");
    const page = await chrome.page();
    await page.goto(provider.link);
    await h1Is(page, "Files");

    await tap(page, "#docs");
    await h1Is(page, "Index of /docs/");
    await tap(page, 'a[href="a.md"]');
    const tab = await chrome.openedPage("/docs/a.md");
    await tab.front();
    await shows(tab, "First");
    assertEqual(await tab.evaluate<string>("document.title"), "a.md", "the tab is named for the file");
    await until("the relative image loads", () => view<boolean>(tab, "root.querySelector('img').naturalWidth === 8"));
    const got = await inFrame<{ fetched: boolean; head: number; range: string }>(
      page,
      `{
        fetched: (await (await win.fetch('a.md')).text()).startsWith('# First'),
        head: (await win.fetch('a.md', { method: 'HEAD' })).status,
        range: await (await win.fetch('a.md', { headers: { range: 'bytes=0-6' } })).text(),
      }`,
    );
    assertEqual(got, { fetched: true, head: 200, range: "# First" }, "a fetch, HEAD or Range gets the file itself");
    assert(
      await tab.evaluate<boolean>("fetch(location.href).then(() => false, () => true)"),
      "the rendered page may fetch nothing",
    );

    ctx.log("the switch and a heading, kept by a reload");
    await view(tab, "(root.querySelectorAll('.md-switch button')[1].click(), true)");
    assertEqual(await tab.evaluate<string>("location.hash"), "#~raw", "raw is in the address");
    await tab.reload();
    await until("a reload stays raw", () => view<boolean>(tab, "!root.querySelector('.md-raw').hidden"));
    await view(tab, "(root.querySelectorAll('.md-switch button')[0].click(), true)");
    await shows(tab, "First");
    await view(tab, "(root.querySelector('a[href=\"#far-away\"]').click(), true)");
    const atHeading = "Math.abs(root.getElementById('user-content-far-away')?.getBoundingClientRect().top) < 100";
    await until("the heading link scrolls", () => view<boolean>(tab, atHeading));
    await tab.reload();
    await until("a reload opens at the heading", () => view<boolean>(tab, atHeading));

    ctx.log("no load and no Back shows the source");
    // In every frame of every document of the tab, from its start.
    await tab.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.__flash = 0
        const sample = () => {
          const source = document.querySelector('#agent-tunnel-source')
          if (source && getComputedStyle(source).visibility === 'visible') window.__flash++
          requestAnimationFrame(sample)
        }
        sample()`,
    });
    // A slow network, so the renderer is not there at the first frame.
    await tab.send("Network.enable");
    await tab.send("Network.setCacheDisabled", { cacheDisabled: true });
    await tab.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 300,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
    const unflashed = async (when: string) =>
      assertEqual(await tab.evaluate<number>("window.__flash"), 0, `no frame of the source ${when}`);
    await tab.reload();
    await shows(tab, "First");
    await unflashed("on a load");

    ctx.log("a link to another file, and Back");
    await view(tab, "(root.querySelector('a[href$=\"/b.md\"]').click(), true)");
    await shows(tab, "Second");
    await unflashed("on the way to the next file");
    await tab.evaluate("history.back()");
    await shows(tab, "First");
    await unflashed("on Back");

    ctx.log("other text stays as it was");
    const text = await chrome.newPage();
    await text.goto((await tab.evaluate<string>("location.origin + location.pathname")).replace("a.md", "n.txt"));
    await until("the text page", () => text.evaluate<boolean>("document.querySelector('pre')?.textContent === 'plain\\n'"));
    assert(await text.evaluate<boolean>("!document.querySelector('script')"), "with no renderer");

    ctx.log("after the shell closes, the tab goes to the shell link");
    // Closed, not left: a page kept for Back would still count as the shell.
    await page.close();
    await tab.goto(await tab.evaluate<string>("location.origin + location.pathname"));
    await until("the tab is at the shell link", () =>
      tab.evaluate<boolean>("/^\\/share\\/[^_][^/]*\\/docs\\/a\\.md$/.test(location.pathname)"),
    );
  },
} satisfies Scenario;
