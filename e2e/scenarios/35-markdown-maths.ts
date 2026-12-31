import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Scenario } from "../lib/scenario";
import { barSays, h1Is, inFrame } from "../lib/viewer";
import { assert, assertEqual, until } from "../lib/wait";

const MATH = await Bun.file(join(import.meta.dir, "../../fixtures/site/markdown/math.md")).text();
/** `count` formulas of `tex`, each a paragraph. */
const formulas = (tex: string, count: number) => `$${tex}$\n\n`.repeat(count);
const nest = (open: string, close: string, times: number) => `${open.repeat(times)}x${close.repeat(times)}`;
const tenOf = (macro: string) => macro.repeat(10);
/** Formulas that each cost much, or ask for much, up to the file's limits. */
const HOSTILE: Record<string, string> = {
  // Each macro calls the one before 10 times, and the first calls itself.
  chains: formulas(
    String.raw`\def\a{xxxxxxxxxx}\def\b{` +
      tenOf(String.raw`\a`) +
      String.raw`}\def\c{` +
      tenOf(String.raw`\b`) +
      String.raw`}\c\c\c`,
    300,
  ),
  // Few expansions that each write much: 14 MiB from the first, were 1000 allowed.
  written: formulas(
    String.raw`\def\a{` + "x".repeat(1400) + String.raw`}\def\b{` + String.raw`\a`.repeat(240) + String.raw`}\b\b\b\b`,
    1,
  ),
  repeated: formulas(String.raw`\def\a{` + "x".repeat(950) + "}" + String.raw`\a`.repeat(500), 25),
  nested: formulas(
    String.raw`\def\a{` + "x".repeat(900) + String.raw`}\def\b{` + String.raw`\a`.repeat(30) + "}" + String.raw`\b`.repeat(30),
    25,
  ),
  // A macro that pastes its argument, more at each turn.
  pasted: formulas(String.raw`\def\d#1{\d{#1#1}}\d{x}`, 100),
  endless: formulas(String.raw`\def\a{\a\a}\a`, 1000),
  // Many expansions under the limit, each with a root.
  expansions: formulas(String.raw`\def\a{` + String.raw`\sqrt{x}`.repeat(100) + "}" + String.raw`\a`.repeat(9), 500),
  rules: formulas(String.raw`\rule{100000em}{100000em}\kern{100000em}x\raisebox{100000em}{y}`, 700),
  braces: formulas(nest("{", "}", 990), 25),
  roots: formulas(nest(String.raw`\sqrt{`, "}", 280), 25),
  fractions: formulas(nest(String.raw`\frac1{`, "}", 240), 25),
  long: formulas(String.raw`\sum_{i}\frac{x}{y}`.repeat(100), 100),
  links: formulas(String.raw`\href{javascript:alert(1)}{x}\includegraphics{https://example.com/a.png}`, 10),
  many: formulas(String.raw`\sum_{i=1}^{n} \frac{\sqrt{x_i}}{y}`, 3000),
};

/** Lecture notes: many ordinary formulas, about 2.6 KB of HTML each. All draw. */
const HONEST = [
  String.raw`e^{i\pi} + 1 = 0`,
  String.raw`x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}`,
  String.raw`\sum_{i=1}^{n} i = \frac{n(n+1)}{2}`,
  String.raw`\int_0^1 x^2 \, dx = \frac{1}{3}`,
  String.raw`\lim_{x \to 0} \frac{\sin x}{x} = 1`,
  String.raw`a^2 + b^2 = c^2`,
  String.raw`\nabla \cdot \vec{E} = \frac{\rho}{\varepsilon_0}`,
  String.raw`P(A \mid B) = \frac{P(B \mid A)P(A)}{P(B)}`,
];
const NOTES = Array.from({ length: 900 }, (_, i) => `$${HONEST[i % HONEST.length]}$\n\n`).join("");
const CASES: Record<string, string> = { ...HOSTILE, notes: NOTES };

type Seen = {
  math: number;
  display: number;
  errors: number;
  code: string[];
  links: number;
  fonts: number;
  wide: boolean;
  told: boolean;
};

const ROOT = "(doc.getElementById('agent-tunnel-file') ?? doc.querySelector('agent-tunnel-md:not([data-layer])'))?.shadowRoot";

export default {
  name: "folder-markdown-maths",
  checks: "formulas show typeset with our fonts, both ways, prices stay text, and hostile ones are bounded",
  async run(ctx) {
    const dir = ctx.folder("site", {
      "index.html": `<!doctype html><h1>Home</h1>${["math", ...Object.keys(CASES)].map((name) => `<a id="${name}" href="${name}.md">${name}</a> `).join("")}`,
    });
    writeFileSync(join(dir, "math.md"), MATH);
    for (const [name, text] of Object.entries(CASES)) writeFileSync(join(dir, `${name}.md`), `# ${name}\n\n${text}`);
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
          told: !!root.querySelector('.md-note'),
        })(${ROOT})`,
      );
    await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 800, deviceScaleFactor: 2, mobile: true });
    const open = (id: string) => inFrame(page, `doc.getElementById('${id}').click()`);

    const drawn = async (where: string) => {
      ctx.log(where);
      await until("the formulas draw", async () => ((await seen())?.math ?? 0) >= 18, 30_000);
      await until("a font of ours loads", async () => ((await seen())?.fonts ?? 0) > 0);
      const now = (await seen())!;
      assertEqual(now.math, 18, "every formula of the file");
      assertEqual(now.display, 7, "the blocks stand apart");
      assertEqual(now.errors, 1, "the broken one stays as written");
      assertEqual(now.code, ["\\frac{1}{"], "as its source");
      assertEqual(now.links, 0, "a link in a formula is none");
      assert(!now.wide, "a wide formula does not widen the page");
      assert(
        await inFrame<boolean>(
          page,
          `[...${ROOT}.querySelectorAll('.md-math-display')].some((box) => box.scrollWidth > box.clientWidth + 100)`,
        ),
        "it scrolls in its own box",
      );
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
    for (const name of Object.keys(CASES)) {
      await page.evaluate("window.__gap = 0");
      const from = Date.now();
      await open(name);
      // No more formulas come: each is drawn, refused, or past the limits.
      let before = "";
      let done = from;
      await until(
        `${name} settles`,
        async () => {
          const now = await seen();
          const text = JSON.stringify(now);
          if (text !== before) done = Date.now();
          before = text;
          return now != null && (now.math + now.errors > 0 || now.told) && Date.now() - done > 1500;
        },
        90_000,
      );
      const now = (await seen())!;
      const gap = await page.evaluate<number>("Math.round(window.__gap)");
      ctx.log(`${name}: ${now.math} drawn, ${now.errors} refused by KaTeX, in ${done - from} ms, worst frame gap ${gap} ms`);
      assert(now.math <= 1000, `${name}: no more than the limit (${now.math})`);
      if (name === "notes") assertEqual(now.math, 900, "every ordinary formula draws");
      assertEqual(now.links, 0, `${name}: no link and no image of a formula`);
      assert(!now.wide, `${name}: the page is no wider`);
      assert(gap < 200, `${name}: the page stays alive (worst ${gap})`);
      await barSays(page, "connected");
      await inFrame(page, "win.history.back()");
      await h1Is(page, "Home");
    }
  },
} satisfies Scenario;
