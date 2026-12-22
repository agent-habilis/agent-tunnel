import type { Scenario } from "../lib/scenario";
import { h1Is, inFrame, tap } from "../lib/viewer";
import { assert, assertEqual, until } from "../lib/wait";

/** The most text a file shows in place (TEXT_PAGE_MAX_BYTES in web/src/client/utils/file-page). */
const SHOWN_MAX = 2 * 1024 * 1024;
const LONG = SHOWN_MAX + 100_000;

const PAGE = `<!doctype html><html><head><meta charset="utf-8"></head><body><h1>Texts</h1>
<p><a id="short" href="short.txt">short</a></p><p><a id="long" href="long.txt">long</a></p></body></html>`;

/** What the file shown in place holds: how much text, and its link to the whole file, if any. */
type Layer = { length: number; cut: boolean; link: { text: string; target: string; href: string } | null };
const LAYER = `(() => {
  const layer = doc.getElementById('agent-tunnel-file')
  const text = layer?.querySelector('pre')?.textContent ?? ''
  if (text === '') return null
  const link = layer.querySelector('a')
  return {
    length: text.length,
    cut: text.endsWith('… cut: the file is longer.'),
    link: link && { text: link.textContent, target: link.target, href: link.href },
  }
})()`;

export default {
  name: "folder-long-text",
  checks: "text past 2 MB shows cut in place, with a link that opens the whole file in a tab; short text has no link",
  async run(ctx) {
    const dir = ctx.folder("site", { "index.html": PAGE, "short.txt": "all of it", "long.txt": "a".repeat(LONG) });
    const provider = await ctx.provider("provider", ["folder", dir]);
    const chrome = await ctx.chrome("viewer");
    const page = await chrome.page();
    await page.goto(provider.link);
    await h1Is(page, "Texts");

    await tap(page, "#short");
    const short = await until("the short text shows in place", () => inFrame<Layer | null>(page, LAYER));
    assertEqual([short.length, short.cut, short.link], [9, false, null], "short text shows whole, with no link");
    await inFrame(page, "win.history.back()");
    await until("Back closes the text", () => inFrame<boolean>(page, `!doc.getElementById('agent-tunnel-file')`));

    await tap(page, "#long");
    const long = await until("the long text shows in place, with its link", async () => {
      const layer = await inFrame<Layer | null>(page, LAYER);
      return layer?.link ? layer : null;
    });
    assert(long.cut && long.length < LONG, `the text is cut (${long.length} of ${LONG})`);
    assertEqual(
      [long.link?.text, long.link?.target, long.link?.href.endsWith("/long.txt")],
      ["Open the whole file", "_blank", true],
      "the cut text has a link to the whole file, in a tab",
    );

    await tap(page, "#agent-tunnel-file a");
    const tab = await chrome.openedPage("/long.txt");
    const whole = await until("the tab shows the whole file", async () => {
      const length = await tab.evaluate<number>("document.body?.innerText.length ?? 0");
      return length >= LONG && length;
    });
    ctx.log(`the tab holds ${whole} characters`);
    assertEqual(await tab.evaluate<string>("document.contentType"), "text/plain", "the tab gets the file itself");
  },
} satisfies Scenario;
