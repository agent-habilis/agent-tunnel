import type { Page } from "../lib/chrome";
import type { Scenario } from "../lib/scenario";
import { SAMPLE_SITE } from "../lib/scenario";
import { h1Is, inFrame, tap } from "../lib/viewer";
import { assertEqual, until } from "../lib/wait";

/** The heading of the file on screen: the topmost layer that is visible; `null` if it has nothing. */
const ON_SCREEN = `(() => {
  const layers = [...doc.querySelectorAll('agent-tunnel-md')].filter((e) => win.getComputedStyle(e).visibility !== 'hidden')
  return layers.at(-1)?.shadowRoot?.querySelector('.md h1')?.textContent ?? null
})()`;

/** Run `step` in the history, and what every frame of the next second has on screen. */
const frames = (page: Page, step: "back" | "forward") =>
  inFrame<(string | null)[]>(
    page,
    `new Promise((resolve) => {
      const seen = []
      win.addEventListener('popstate', () => {
        const from = performance.now()
        const sample = () => {
          seen.push(${ON_SCREEN})
          if (performance.now() - from < 1000) win.requestAnimationFrame(sample)
          else resolve(seen)
        }
        sample()
      }, { once: true })
      win.history.${step}()
    })`,
  );

export default {
  name: "folder-markdown-back",
  checks: "Back and Forward between rendered files show no empty frame, and keep each file's scroll",
  async run(ctx) {
    const provider = await ctx.provider("provider", ["folder", SAMPLE_SITE]);
    const chrome = await ctx.chrome("viewer");
    const page = await chrome.page();
    await page.goto(provider.link);
    await h1Is(page, "agent-tunnel fixture");
    await inFrame(
      page,
      `(() => { const a = doc.createElement('a'); a.id = 'md'; a.href = 'markdown/all-features.md'; a.textContent = 'md'; doc.body.prepend(a) })()`,
    );

    const shows = (title: string) =>
      until(`${title} is on screen`, () => inFrame<boolean>(page, `${ON_SCREEN} === ${JSON.stringify(title)}`));
    const layer = `doc.getElementById('agent-tunnel-file')`;
    const open = (file: string) => inFrame(page, `${layer}.shadowRoot.querySelector('a[href$="/${file}"]').click()`);
    const scroll = () => inFrame<number>(page, `${layer}.scrollTop`);

    await tap(page, "#md");
    await shows("All features");
    await inFrame(page, `${layer}.scrollTop = 120`);
    await open("tables.md");
    await shows("Tables and text");
    await inFrame(page, `${layer}.scrollTop = 300`);
    // A third file: the tables file links none, so from a link of our own in it.
    await inFrame(
      page,
      `(() => { const root = ${layer}.shadowRoot; const a = doc.createElement('a'); a.href = new URL('alerts.md', win.location.href).href; root.querySelector('.md').append(a); a.click() })()`,
    );
    await shows("Alerts");

    for (const [step, title, top] of [
      ["back", "Tables and text", 300],
      ["back", "All features", 120],
      ["forward", "Tables and text", 300],
      ["forward", "Alerts", 0],
    ] as const) {
      const seen = await frames(page, step);
      const wrong = seen.filter((each) => each !== title);
      ctx.log(`${step} to ${title}: ${seen.length} frames, ${wrong.length} without it`);
      assertEqual([...new Set(wrong)], [], `every frame after ${step} shows ${title}`);
      assertEqual(await scroll(), top, `${title} keeps its scroll`);
    }

    ctx.log("Back to the page under them");
    await inFrame(page, "win.history.go(-3)");
    await until("no file is on screen", () => inFrame<boolean>(page, `${ON_SCREEN} === null`));

    ctx.log("Back from a file's own page, which a reload left there, loads the page under it");
    await tap(page, "#md");
    await until("the file is in place", () => inFrame<boolean>(page, `${ON_SCREEN} !== null`));
    await inFrame(page, "void win.location.reload()");
    await until("it is on its own page", () =>
      inFrame<boolean>(page, `!doc.getElementById('agent-tunnel-file') && doc.querySelector('agent-tunnel-md') !== null`),
    );
    await inFrame(page, "win.history.back()");
    await h1Is(page, "agent-tunnel fixture");
  },
} satisfies Scenario;
