import type { Scenario } from "../lib/scenario";
import { frameFetch, framePath, h1Is, inFrame, onWebRtc } from "../lib/viewer";
import { assert, assertEqual } from "../lib/wait";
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
    assert(path.startsWith("/share/_site/") && path.endsWith("/welcome"), `the redirect stays in the frame (got ${path})`);

    // An app reads these, Origin for a CSRF check for one. The form must send what a browser sends.
    const seen = new Map(JSON.parse((await frameFetch(tab, "/api/last-login")).text) as [string, string][]);
    assertEqual(seen.get("origin"), `http://127.0.0.1:${app.port}`, "the app gets the Origin of its own address");
    assertEqual(
      seen.get("user-agent"),
      await tab.evaluate<string>("navigator.userAgent"),
      "the app gets the User-Agent of the browser",
    );
    assertEqual(seen.get("content-type"), "application/x-www-form-urlencoded", "the app gets the content type of the form");
  },
} satisfies Scenario;
