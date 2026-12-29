import type { Page } from "../lib/chrome";
import type { Context, Scenario } from "../lib/scenario";
import { h1Is, inFrame, tap } from "../lib/viewer";
import { assertEqual, until } from "../lib/wait";

const PAGE = `<!doctype html><html><head><meta charset="utf-8"></head><body><h1>Files</h1>
<p><a id="out" href="out.md">out</a></p><p><a id="code" href="code.md">code</a></p><p><a id="big" href="big.markdown">big</a></p></body></html>`;

/** 1 pixel. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpH1QAAAABJRU5ErkJggg==",
  "base64",
);

/** The rendered article of the file in place, or of its own page. */
const view = <T>(page: Page, expression: string) =>
  inFrame<T>(
    page,
    `((root) => root && ((md) => (${expression}))(root.querySelector('.md')))((doc.getElementById('agent-tunnel-file') ?? doc.querySelector('agent-tunnel-md'))?.shadowRoot)`,
  );

/** An image host that notes what each request says of where it came from. */
async function imageHost(ctx: Context) {
  const asked: { path: string; referer: string | null }[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      asked.push({ path: new URL(request.url).pathname, referer: request.headers.get("referer") });
      return new Response(PNG, { headers: { "content-type": "image/png", "cache-control": "no-store" } });
    },
  });
  await ctx.adopt(server);
  return { url: `http://127.0.0.1:${server.port}`, asked };
}

export default {
  name: "folder-markdown-safety",
  checks: "an outside host of a Markdown file learns nothing of the share; a part that does not load leaves the source",
  async run(ctx) {
    const host = await imageHost(ctx);
    const out = (way: string) =>
      `![a](${host.url}/${way}-image.png)\n\n<picture><source srcset="${host.url}/${way}-source.png"><img src="${host.url}/${way}-fallback.png"></picture>\n`;
    const dir = ctx.folder("site", {
      "index.html": PAGE,
      "out.md": `# Outside\n\n${out("shown")}\n[away](${host.url}/away)\n`,
      "code.md": "# Code\n\n```js\nconst a = 1\n```\n",
      "big.markdown": `# Big\n\n${"word ".repeat(120_000)}\n`,
    });
    const provider = await ctx.provider("provider", ["folder", dir]);
    const chrome = await ctx.chrome("viewer");
    const page = await chrome.page();
    await page.goto(provider.link);
    await h1Is(page, "Files");
    const home = await inFrame<string>(page, "win.location.href");

    ctx.log("outside images, in place and on the own page");
    const asked = async (count: number) => {
      await until("the outside host is asked for the images", async () => host.asked.length >= count);
      assertEqual(
        host.asked.map((each) => each.referer),
        host.asked.map(() => null),
        "no request says where it came from",
      );
    };
    await tap(page, "#out");
    await asked(2);
    const link = await view<string[]>(page, `[...md.querySelectorAll('a[href$="/away"]')].map((a) => a.target + ' ' + a.rel)`);
    assertEqual(link, ["_blank noopener noreferrer"], "an outside link opens apart, with no referrer");
    host.asked.length = 0;
    await inFrame(page, "void win.location.reload()");
    await asked(2);

    ctx.log("a file past 512 KiB shows raw until asked");
    const load = (url: string) => inFrame(page, `void win.location.assign(${JSON.stringify(url)})`);
    await load(home);
    await h1Is(page, "Files");
    await tap(page, "#big");
    await until("the big file shows raw", () =>
      view<boolean>(
        page,
        "!md && !root.querySelector('.md-raw').hidden && root.querySelector('.md-raw').textContent.length > 500000",
      ),
    );
    await view(page, "(root.querySelector('.md-switch button').click(), true)");
    await until("the switch renders it", () => view<boolean>(page, "md?.querySelector('h1')?.textContent === 'Big'"));

    // A fresh tab of the same browser, so no part is in the module map yet.
    ctx.log("the colours do not load");
    const blocked = async (pattern: string) => {
      await page.send("Network.enable");
      await page.send("Network.setCacheDisabled", { cacheDisabled: true });
      await page.send("Network.setBlockedURLs", { urls: [pattern] });
      await page.navigate(provider.link);
      await h1Is(page, "Files");
      await tap(page, "#code");
    };
    await blocked("*/_agent-tunnel/highlight-*");
    await until("the code stays as source, and says to reload", () =>
      view<boolean>(
        page,
        "!!md?.querySelector('.md-note')?.textContent.includes('Reload') && md.querySelector('pre').textContent.includes('const a = 1')",
      ),
    );

    ctx.log("the renderer does not load");
    await blocked("*/_agent-tunnel/markdown.js");
    await until("the source shows", () =>
      inFrame<boolean>(page, `doc.getElementById('agent-tunnel-file')?.querySelector('pre')?.textContent.startsWith('# Code')`),
    );
    await inFrame(page, "void win.location.reload()");
    // Unseen for 1 s, then shown, as no renderer came.
    await until("its own page shows the source too", () =>
      inFrame<boolean>(
        page,
        `((pre) => pre?.textContent.startsWith('# Code') && win.getComputedStyle(pre).visibility === 'visible')(doc.querySelector('pre#agent-tunnel-source'))`,
      ),
    );
  },
} satisfies Scenario;
