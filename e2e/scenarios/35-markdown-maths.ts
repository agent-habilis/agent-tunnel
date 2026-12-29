import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Scenario } from "../lib/scenario";
import { barSays, h1Is, inFrame } from "../lib/viewer";
import { assert, assertEqual, until } from "../lib/wait";

const MATH = await Bun.file(join(import.meta.dir, "../../fixtures/site/markdown/math.md")).text();
/** Formulas that call themselves, ask for much room, or are far too many. */
const HOSTILE = [
  "# Hostile",
  "$\\def\\a{\\a\\a}\\a$",
  "$\\rule{100000em}{100000em}$",
  "$\\href{javascript:alert(1)}{x}$ $\\includegraphics{https://example.com/a.png}$",
  `$$\n${"x".repeat(5000)}\n$$`,
  "$\\sum_{i=1}^{n} \\frac{\\sqrt{x_i}}{y}$ ".repeat(3000),
].join("\n\n");

type Seen = { math: number; display: number; errors: number; code: string[]; links: number; fonts: number; wide: boolean };

const ROOT = "(doc.getElementById('agent-tunnel-file') ?? doc.querySelector('agent-tunnel-md:not([data-layer])'))?.shadowRoot";

export default {
  name: "folder-markdown-maths",
  checks: "formulas show typeset with our fonts, both ways, prices stay text, and hostile ones are bounded",
  async run(ctx) {
    const dir = ctx.folder("site", {
      "index.html": '<!doctype html><h1>Home</h1><a id="math" href="math.md">m</a><a id="hostile" href="hostile.md">h</a>',
    });
    writeFileSync(join(dir, "math.md"), MATH);
    writeFileSync(join(dir, "hostile.md"), HOSTILE);
    const provider = await ctx.provider("provider", ["folder", dir]);
    const chrome = await ctx.chrome("viewer");
    const page = await chrome.page();
    await page.goto(provider.link);
    await h1Is(page, "Home");

    const seen = () =>
      inFrame<Seen | null>(
        page,
        `((root) => root && {
          math: root.querySelectorAll('.katex').length,
          display: root.querySelectorAll('.katex-display').length,
          errors: root.querySelectorAll('.md-math-error').length,
          code: [...root.querySelectorAll('code[class^="language-math"]')].slice(0, 4).map((c) => c.textContent),
          links: root.querySelectorAll('.md-math a, .md-math img').length,
          fonts: [...doc.fonts].filter((f) => f.family.startsWith('KaTeX') && f.status === 'loaded').length,
          wide: root.host.scrollWidth > root.host.clientWidth,
        })(${ROOT})`,
      );
    const open = (id: string) => inFrame(page, `doc.getElementById('${id}').click()`);

    const drawn = async (where: string) => {
      ctx.log(where);
      await until("the formulas draw", async () => ((await seen())?.math ?? 0) >= 5, 30_000);
      await until("a font of ours loads", async () => ((await seen())?.fonts ?? 0) > 0);
      const now = (await seen())!;
      assertEqual(now.math, 5, "2 in the line, 2 blocks, 1 in code form");
      assertEqual(now.display, 2, "the blocks stand apart");
      assertEqual(now.errors, 1, "the broken one stays as written");
      assertEqual(now.code, ["\\frac{1}{"], "as its source");
      assert(
        await inFrame<boolean>(page, `${ROOT}.querySelector('article').textContent.includes('$5 and a week $10')`),
        "prices are text",
      );
    };

    await open("math");
    await drawn("in place");
    await inFrame(page, "win.history.back()");
    await h1Is(page, "Home");
    await inFrame(page, "void win.location.assign(new URL('math.md', win.location.href))");
    await drawn("on its own page");
    await inFrame(page, "win.history.back()");
    await h1Is(page, "Home");

    ctx.log("hostile formulas");
    await page.evaluate(
      `(() => { window.__gap = 0; let last = performance.now(); const tick = () => { const now = performance.now(); window.__gap = Math.max(window.__gap, now - last); last = now; requestAnimationFrame(tick) }; requestAnimationFrame(tick) })()`,
    );
    const from = Date.now();
    await open("hostile");
    await until("the limits are told", () => inFrame<boolean>(page, `!!${ROOT}?.querySelector('.md-note')`), 30_000);
    await until("the formulas draw", async () => ((await seen())?.math ?? 0) > 900, 60_000);
    const took = Date.now() - from;
    const now = (await seen())!;
    const gap = await page.evaluate<number>("Math.round(window.__gap)");
    ctx.log(`${now.math} drawn in ${took} ms, worst frame gap: ${gap} ms`);
    assert(now.math < 1000, `no more than the limit (${now.math})`);
    assert(now.errors >= 1, "a macro that calls itself ends");
    assertEqual(now.links, 0, "no link and no image of a formula");
    assert(!now.wide, "a huge rule does not widen the page");
    assert(gap < 500, `the page stays alive (worst ${gap})`);
    await barSays(page, "connected");
  },
} satisfies Scenario;
