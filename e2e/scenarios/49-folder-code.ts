import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Scenario } from "../lib/scenario";
import { h1Is, inFrame, tap } from "../lib/viewer";
import { assertEqual, until } from "../lib/wait";

const CODE = 'func main() {\n    println("<b>é</b>")\n}\n';
const VIDEO = new Uint8Array(50 * 188).fill(0xff);
for (let at = 0; at < VIDEO.length; at += 188) VIDEO[at] = 0x47;

const PAGE = `<!doctype html><html><head><meta charset="utf-8"></head><body><h1>Code</h1>
<p><a id="code" href="main.go">code</a></p><p><a id="video" href="clip.ts">video</a></p></body></html>`;

/** A code file is text wherever it is opened; a video with the same ending is saved. */
export default {
  name: "folder-code",
  checks: "a code file of a folder opens as text, in place, by its link and in a tab; a video .ts is saved",
  async run(ctx) {
    const site = ctx.folder("site", { "index.html": PAGE, "main.go": CODE, Makefile: "all:\n\techo hi\n" });
    writeFileSync(join(site, "clip.ts"), VIDEO);
    const saves = join(ctx.dir, "saves");
    mkdirSync(saves);
    const provider = await ctx.provider("provider", ["folder", site]);
    const chrome = await ctx.chrome("viewer");
    const page = await chrome.page();
    await page.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: saves });

    ctx.log("by its link");
    for (const [name, text] of [
      ["main.go", CODE],
      ["Makefile", "all:\n\techo hi\n"],
    ] as const) {
      await page.goto(new URL(name, provider.link).href);
      await until(`${name} shows as text`, () =>
        inFrame<boolean>(page, `doc.querySelector('pre')?.textContent === ${JSON.stringify(text)}`),
      );
    }

    ctx.log("in place, over the page that links it");
    await page.goto(provider.link);
    await h1Is(page, "Code");
    await tap(page, "#code");
    const layer = "doc.getElementById('agent-tunnel-file')";
    await until("the code shows in place", () =>
      inFrame<boolean>(page, `${layer}?.querySelector('pre')?.textContent === ${JSON.stringify(CODE)}`),
    );
    const frame = await inFrame<string>(page, "win.location.href");
    await inFrame(page, "win.history.back()");
    await until("Back closes it", () => inFrame<boolean>(page, `!${layer}`));

    ctx.log("the file itself, in a tab");
    await inFrame(page, `win.open(${JSON.stringify(frame)}, '_blank', 'noopener') && null`);
    const tab = await chrome.openedPage("/main.go");
    await until("the tab shows the code", () => tab.evaluate<boolean>("document.body?.innerText.includes('func main()')"));
    assertEqual(await tab.evaluate<string>("document.contentType"), "text/plain", "the type in the tab");

    ctx.log("a page that loads it gets the type of the provider");
    const type = await inFrame<string>(page, "win.fetch('main.go').then((answer) => answer.headers.get('content-type'))");
    assertEqual(type, "application/octet-stream", "the type for a fetch");
    assertEqual(readdirSync(saves), [], "nothing is saved so far");

    ctx.log("a video with the same ending");
    await tap(page, "#video");
    await until("the video is saved", () => existsSync(join(saves, "clip.ts")));
    await h1Is(page, "Code");
    assertEqual(await inFrame<boolean>(page, `!!${layer}`), false, "no layer is left");
  },
} satisfies Scenario;
