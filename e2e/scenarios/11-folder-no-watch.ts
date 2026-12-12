import { writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Scenario } from "../lib/scenario";
import { frameFetch, h1Is, inFrame } from "../lib/viewer";
import { assert, holds } from "../lib/wait";

export default {
  name: "folder-no-watch",
  checks: "with --no-watch an edit does not reload the page, and shows on the next request",
  async run(ctx) {
    const dir = ctx.folder("site", { "index.html": "<h1>Before</h1>" });
    const provider = await ctx.provider("provider", ["folder", dir, "--no-watch"]);
    assert(!provider.proc.printed(/reloads the open pages/), "the provider does not offer hot reload");
    const tab = await (await ctx.chrome("viewer")).page();
    await tab.goto(provider.link);
    await h1Is(tab, "Before");
    await inFrame(tab, "win.marked = true");

    writeFileSync(join(dir, "index.html"), "<h1>After</h1>");
    await holds(
      async () => (await inFrame<boolean>(tab, `win.marked === true && doc.querySelector('h1').textContent === 'Before'`)) === true,
      "the page stays as it was",
    );
    const next = await frameFetch(tab, "./", { cache: "no-store" });
    assert(next.text.includes("After"), "the edit shows on the next request");
  },
} satisfies Scenario;
