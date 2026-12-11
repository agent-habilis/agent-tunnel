import { writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Page } from "../lib/chrome";
import type { Scenario } from "../lib/scenario";
import { inFrame } from "../lib/viewer";
import { assert, until } from "../lib/wait";

const page = (title: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="site.css"></head><body><h1>${title}</h1></body></html>`;

type Frame = { h1: string; color: string; marked: boolean };
const readFrame = (tab: Page) =>
  inFrame<Frame | null>(
    tab,
    `doc.readyState === 'complete' && doc.querySelector('h1')
      ? { h1: doc.querySelector('h1').textContent, color: win.getComputedStyle(doc.querySelector('h1')).color, marked: win.marked === true }
      : null`,
  );

export default {
  name: "folder-reload",
  checks: "a CSS edit swaps the styles in place; an HTML edit reloads the page",
  async run(ctx) {
    const dir = ctx.folder("site", { "index.html": page("Before"), "site.css": "h1 { color: rgb(10, 20, 30) }" });
    const provider = await ctx.provider("provider", ["folder", dir]);
    const tab = await (await ctx.chrome("viewer")).page();
    await tab.goto(provider.link);
    await until("the page renders", async () => (await readFrame(tab))?.color === "rgb(10, 20, 30)");
    // A mark on the page's window: a reload loses it, a style swap does not.
    await inFrame(tab, "win.marked = true");

    ctx.log("edit the CSS");
    writeFileSync(join(dir, "site.css"), "h1 { color: rgb(200, 100, 50) }");
    const styled = await until("the new color shows", async () => {
      const frame = await readFrame(tab);
      return frame?.color === "rgb(200, 100, 50)" && frame;
    });
    assert(styled.marked, "a CSS edit shows without a reload");
    await provider.proc.waitFor(/~ changed \/site\.css/);

    ctx.log("edit the HTML");
    writeFileSync(join(dir, "index.html"), page("After"));
    const reloaded = await until("the new heading shows", async () => {
      const frame = await readFrame(tab);
      return frame?.h1 === "After" && frame;
    });
    assert(!reloaded.marked, "an HTML edit reloads the page");
    assert(reloaded.color === "rgb(200, 100, 50)", "the reloaded page keeps the new CSS");
  },
} satisfies Scenario;
