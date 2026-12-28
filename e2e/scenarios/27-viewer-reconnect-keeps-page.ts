import type { Page } from "../lib/chrome";
import type { Scenario } from "../lib/scenario";
import { barSays, h1Is, inFrame } from "../lib/viewer";
import { assert, until } from "../lib/wait";

const page = (title: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="site.css"></head><body><h1>${title}</h1><div style="height:6000px">long</div></body></html>`;

type Seen = { marked: boolean; y: number };
const seen = (tab: Page) => inFrame<Seen>(tab, "({ marked: win.marked === true, y: win.scrollY })");

/**
 * A viewer in the background loses its tunnel: the browser slows its timers. When it is back, the
 * page it shows must stay as it is, unless its files changed.
 */
export default {
  name: "viewer-reconnect-keeps-page",
  checks: "a new connection leaves an unchanged page alone, and shows a page that changed meanwhile",
  timeoutMs: 180_000,
  async run(ctx) {
    const dir = ctx.folder("site", { "index.html": page("Before"), "site.css": "h1 { color: rgb(10, 20, 30) }" });
    const provider = await ctx.provider("provider", ["folder", dir]);
    const tab = await (await ctx.chrome("viewer")).page();
    await tab.goto(provider.link);
    await h1Is(tab, "Before");
    await barSays(tab, "connected");
    // A mark on the page's window: a reload loses it.
    await inFrame(tab, "(win.marked = true, win.scrollTo(0, 2000))");

    const drop = async (meanwhile = () => {}) => {
      provider.proc.pause(true);
      await barSays(tab, "disconnected", 60_000);
      meanwhile();
      provider.proc.pause(false);
      await barSays(tab, "connected", 60_000);
    };

    await drop();
    // Long enough for a reload to show.
    await Bun.sleep(3_000);
    const same = await seen(tab);
    ctx.log(`after the new connection: ${JSON.stringify(same)}`);
    assert(same.marked, "the unchanged page is not loaded again");
    assert(same.y === 2000, `the page keeps its place (got ${same.y})`);

    await drop(() => ctx.write(dir, "index.html", page("After")));
    await until("the page that changed meanwhile shows", () =>
      inFrame<boolean>(tab, "doc.querySelector('h1')?.textContent === 'After'"),
    );
  },
} satisfies Scenario;
