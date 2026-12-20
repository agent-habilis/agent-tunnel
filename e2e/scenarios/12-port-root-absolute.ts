import type { Page } from "../lib/browser";
import type { Scenario } from "../lib/scenario";
import { click, frameFetch, framePath, h1Is, inFrame, onWebRtc, shellPath } from "../lib/viewer";
import { assert, assertEqual, until } from "../lib/wait";
import { appPage, localApp } from "../lib/port-app";

/** The frame shows `title` with the app's root-absolute CSS and JS. */
const styled = (tab: Page, title: string) =>
  until(`the frame shows "${title}" with its CSS and JS`, () =>
    inFrame<boolean>(
      tab,
      `doc.readyState === 'complete' && doc.querySelector('h1')?.textContent === ${JSON.stringify(title)}
        && win.getComputedStyle(doc.querySelector('h1')).color === 'rgb(1, 2, 3)' && doc.body.dataset.script === 'ran'`,
    ),
  );

export default {
  name: "port-root-absolute",
  checks: "a local server's root-absolute CSS, JS, fetch and links stay in the frame",
  async run(ctx) {
    const app = await localApp(ctx);
    const provider = await ctx.provider("provider", ["port", String(app.port)]);
    const tab = await (await ctx.browser("viewer")).page();
    await tab.goto(provider.link);
    await styled(tab, "Port home");
    await onWebRtc(tab);
    assert(appPage("x").includes('href="/style.css"'), "the app links its CSS root-absolute");

    ctx.log("fetch a root-absolute API with a body");
    const echo = await frameFetch(tab, "/api/echo", { method: "POST", body: "ping" });
    const seen = JSON.parse(echo.text) as { method: string; body: string; origin: string | null; referer: string | null };
    assertEqual([seen.method, seen.body], ["POST", "ping"], "the fetch reaches the server with its body");
    assert(seen.origin === null || seen.origin === `http://localhost:${app.port}`, `no foreign origin (got ${seen.origin})`);
    assertEqual(seen.referer, null, "the server gets no referer");

    ctx.log("follow a root-absolute link");
    await click(tab, "#about");
    await styled(tab, "About");
    assert((await framePath(tab)).match(/^\/share\/_site\/[^/]+\/[^/]+\/about$/), "the link stays in the frame");
    await until("the address bar follows", async () => (await shellPath(tab)).endsWith("/about"));

    ctx.log("follow a link to /: the site root, not the web app");
    await click(tab, "#home");
    await h1Is(tab, "Port home");
    assert((await framePath(tab)).startsWith("/share/_site/"), "a link to / stays in the frame");
  },
} satisfies Scenario;
