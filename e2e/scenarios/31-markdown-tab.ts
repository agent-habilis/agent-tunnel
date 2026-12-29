import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Page } from "../lib/chrome";
import type { Scenario } from "../lib/scenario";
import { floatingStatus, h1Is, inFrame, tap } from "../lib/viewer";
import { assert, assertEqual, until } from "../lib/wait";

const PAGE = `<!doctype html><html><head><meta charset="utf-8"></head><body><h1>Files</h1>
<p><a id="docs" href="docs/">docs</a></p></body></html>`;

const A = `# First\n\n[second](b.md) [part](#far-away)\n\n<details><summary>more</summary>\n\nhidden\n\n</details>\n\n![dot](dot.svg)\n\n${"filler\n\n".repeat(60)}## Far away\n\nend\n\n${"filler\n\n".repeat(60)}`;
const DOT = `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="red"/></svg>`;

/** The file the tab shows, in its own shell: its heading, whether the raw view shows, and the renderer's page. */
const view = <T>(tab: Page, expression: string) =>
  inFrame<T>(
    tab,
    `((root) => root && (${expression}))((doc.getElementById('agent-tunnel-file') ?? doc.querySelector('agent-tunnel-md:not([data-layer])'))?.shadowRoot)`,
  );
const shows = (tab: Page, title: string) =>
  until(`the tab renders ${title}`, () => view<boolean>(tab, `root.querySelector('.md h1')?.textContent === '${title}'`));

const TOP = "root.host.ownerDocument.scrollingElement.scrollTop";
const SEEN = "root.querySelector('.md') && !root.querySelector('.md[data-staged]')";

/** How tall the file is in each frame where it is seen. */
const HEIGHTS = `(() => {
  const heights = window.__heights = []
  const tick = () => {
    requestAnimationFrame(tick)
    const host = document.querySelector('agent-tunnel-md:not([data-layer])')
    if (host?.shadowRoot?.querySelector('.md')?.checkVisibility({ visibilityProperty: true })) heights.push(document.scrollingElement.scrollHeight)
  }
  requestAnimationFrame(tick)
})()`;

/** A reload keeps the scroll and an opened section; a file tapped after it starts at its top. */
async function placeKept(tab: Page, where: string) {
  const scrollTo = (top: number) => view(tab, `(${TOP} = ${top}, true)`);
  const at = (what: string) =>
    until(`${what} ${where}`, () =>
      view<boolean>(
        tab,
        `${SEEN} && (${what === "the place is back" ? `root.querySelector('details').open && ${TOP} === 900` : "true"})`,
      ),
    );
  await at("the file is seen");
  await view(tab, "(root.querySelector('details').open = true)");
  await scrollTo(900);
  await Bun.sleep(300);
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: HEIGHTS });
  await tab.reload();
  await at("the place is back");
  await Bun.sleep(1000);
  const heights = await inFrame<number[]>(tab, "win.__heights");
  assertEqual(new Set(heights).size, 1, `1 height after the reload ${where} (${[...new Set(heights)]})`);

  // The other file gets a kept place, as a layer over this one. Loaded then in
  // the frame as a page of its own, it is not one the reader is back at.
  await view(tab, "(root.querySelector('a[href$=\"/b.md\"]').click(), true)");
  await shows(tab, "Second");
  await at("the next file is seen");
  await view(tab, "(root.host.scrollTop = 500, true)");
  await Bun.sleep(300);
  await tab.evaluate("history.back()");
  await shows(tab, "First");
  await inFrame(tab, "void win.location.assign(new URL('b.md', win.location.href))");
  await shows(tab, "Second");
  await at("the next file is seen");
  await Bun.sleep(500);
  assertEqual(await view(tab, TOP), 0, `a file loaded after a reload starts at its top ${where}`);
  await tab.evaluate("history.back()");
  await shows(tab, "First");
}

export default {
  name: "folder-markdown-tab",
  checks:
    "a Markdown file opened from a listing in a tab of its own shows rendered, with its own shell and floating status, and its links stay rendered",
  async run(ctx) {
    const dir = ctx.folder("site", { "index.html": PAGE });
    mkdirSync(join(dir, "docs"));
    for (const [name, text] of Object.entries({
      "a.md": A,
      "b.md": `# Second\n\n${"filler\n\n".repeat(60)}`,
      "dot.svg": DOT,
      "n.txt": "plain\n",
    })) {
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
    const link = await tab.evaluate<string>("location.pathname");
    assert(/^\/share\/[^_][^/]*\/docs\/a\.md$/.test(link), `the tab is at the file's shell link (${link})`);
    assertEqual(await tab.evaluate<number>("history.length"), 1, "with no entry to the raw frame address behind it");
    await floatingStatus(tab, "in a tab opened from the listing");
    await tab.reload();
    await shows(tab, "First");
    await floatingStatus(tab, "after a reload while the listing is open");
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
      await inFrame<boolean>(tab, "win.fetch(win.location.href).then(() => false, () => true)"),
      "the rendered page may fetch nothing",
    );

    ctx.log("the switch and a heading, kept by a reload");
    await view(tab, "(root.querySelectorAll('.md-switch button')[1].click(), true)");
    await until("raw is in the address", () => tab.evaluate<boolean>("location.hash === '#~raw'"));
    await tab.reload();
    await until("a reload stays raw", () => view<boolean>(tab, "!root.querySelector('.md-raw').hidden"));
    await until("and the ring goes", () => tab.evaluate<boolean>("!document.querySelector('#wait.on')"));
    await view(tab, "(root.querySelectorAll('.md-switch button')[0].click(), true)");
    await shows(tab, "First");
    // There, but unseen until the ring is gone.
    await until("the file is seen", () => view<boolean>(tab, "!root.querySelector('.md[data-staged]')"));
    await view(tab, "(root.querySelector('a[href=\"#far-away\"]').click(), true)");
    const atHeading = "Math.abs(root.getElementById('user-content-far-away')?.getBoundingClientRect().top) < 100";
    await until("the heading link scrolls", () => view<boolean>(tab, atHeading));
    await tab.reload();
    await until("a reload opens at the heading", () => view<boolean>(tab, atHeading));

    ctx.log("a reload keeps the scroll and the opened section");
    await placeKept(tab, "in the listing's tab");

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
      assertEqual(await inFrame<number>(tab, "win.__flash"), 0, `no frame of the source ${when}`);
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
    // The frame's own address: its shell is open, so the file is the page.
    const framed = await inFrame<string>(tab, "win.location.origin + win.location.pathname");
    await text.goto(framed.replace("a.md", "n.txt"));
    await until("the text page", () => text.evaluate<boolean>("document.querySelector('pre')?.textContent === 'plain\\n'"));
    assert(await text.evaluate<boolean>("!document.querySelector('script')"), "with no renderer");

    ctx.log("after the listing's tab closes, the tab goes on");
    // Closed, not left: a page kept for Back would still count as the shell.
    await page.close();
    await tab.front();
    await tab.reload();
    await shows(tab, "First");
    await floatingStatus(tab, "after a reload with the listing closed");
    assertEqual(await tab.evaluate<string>("location.pathname"), link, "at the same address");

    ctx.log("opened by its link, in a tab of its own");
    const linked = await chrome.newPage();
    await linked.goto(await tab.evaluate<string>("location.origin + location.pathname"));
    await shows(linked, "First");
    await floatingStatus(linked, "opened by its shell link");
    await placeKept(linked, "in a tab of its shell link");

    ctx.log("a link that can not connect yet shows a sign, not only black");
    await provider.stop();
    await linked.reload();
    await until("the loading sign", () =>
      linked.evaluate<boolean>(
        "!!document.querySelector('#wait.on') && getComputedStyle(document.querySelector('#wait')).opacity === '1'",
      ),
    );
  },
} satisfies Scenario;
