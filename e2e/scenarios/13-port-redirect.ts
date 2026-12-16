import type { Scenario } from "../lib/scenario";
import { framePath, h1Is, inFrame, onWebRtc } from "../lib/viewer";
import { assert } from "../lib/wait";
import { localApp } from "../lib/port-app";

export default {
  name: "port-redirect",
  checks: "a form post that the server redirects to its own absolute URL stays in the frame",
  async run(ctx) {
    const app = await localApp(ctx);
    const provider = await ctx.provider("provider", ["port", `127.0.0.1:${app.port}`]);
    const tab = await (await ctx.browser("viewer")).page();
    await tab.goto(provider.link);
    await h1Is(tab, "Port home");
    await onWebRtc(tab);
    await inFrame(tab, "doc.querySelector('#login').submit()");
    await h1Is(tab, "Welcome ada");
    const path = await framePath(tab);
    assert(path.startsWith("/app/_site/") && path.endsWith("/welcome"), `the redirect stays in the frame (got ${path})`);
  },
} satisfies Scenario;
