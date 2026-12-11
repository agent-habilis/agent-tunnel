import { viewSample } from "../lib/setup";
import { SAMPLE_COLOR, click, framePath, h1Is, inFrame } from "../lib/viewer";
import type { Scenario } from "../lib/scenario";
import { assert, assertEqual } from "../lib/wait";

export default {
  name: "folder-slash-redirect",
  checks: "a link to a folder without its slash redirects to it, and the page keeps its CSS",
  async run(ctx) {
    const { page } = await viewSample(ctx);
    await click(page, 'a[href="docs"]');
    await h1Is(page, "Docs");
    const path = await framePath(page);
    assert(path.endsWith("/docs/"), `the frame is on docs/ (got ${path})`);
    const color = await inFrame<string>(page, `win.getComputedStyle(doc.querySelector('h1')).color`);
    assertEqual(color, SAMPLE_COLOR, "the redirected page has its CSS");
  },
} satisfies Scenario;
