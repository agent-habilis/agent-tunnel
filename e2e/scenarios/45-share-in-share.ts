import type { Page } from "../lib/chrome";
import type { Scenario } from "../lib/scenario";
import { h1Is, inFrame, shellPath, tap } from "../lib/viewer";
import { assertEqual, until } from "../lib/wait";

const pathOf = (link: string) => new URL(link).pathname;
const page = (title: string, body: string) => `<!doctype html><title>${title}</title><h1>${title}</h1>${body}`;

/** Wait until the frame shows the page that stands in for a share, and give its text. */
const standIn = (tab: Page) =>
  until("the frame says that the share opens on its own", () =>
    inFrame<string>(tab, `doc.querySelector('#message h1') && doc.querySelector('#message').innerText`),
  );

/** Wait until the frame has loaded a page of its share. */
const loaded = (tab: Page) =>
  until("the frame has a page", () =>
    inFrame<boolean>(tab, "doc.readyState === 'complete' && win.location.pathname.startsWith('/share/_site/')"),
  );

/** A script of the page in the frame goes to `path`: the page itself must be the one that moves, as its worker answers by that. */
const moveByScript = (tab: Page, path: string) =>
  inFrame(tab, `(win.eval(${JSON.stringify(`location.href = ${JSON.stringify(path)}`)}), true)`);

export default {
  name: "share-in-share",
  checks: "a share opened from a share takes the tab, on a real click only; Back returns; else its link shows",
  async run(ctx) {
    const inner = await ctx.provider("inner", ["folder", ctx.folder("in", { "index.html": page("inner", "") })]);
    const link = pathOf(inner.link);
    const middle = await ctx.provider("middle", [
      "folder",
      ctx.folder("mid", { "index.html": page("middle", `<a id="share" href="${link}">inner</a>`) }),
    ]);
    const outer = await ctx.provider("outer", [
      "folder",
      ctx.folder("out", {
        "index.html": page(
          "outer",
          `<a id="share" href="${pathOf(middle.link)}">middle</a> <a id="own" href="/share/photos/">photos</a>`,
        ),
      }),
    ]);
    const tab = await (await ctx.chrome("viewer")).page();

    ctx.log("a click, 2 shares deep, and Back");
    await tab.goto(outer.link);
    await h1Is(tab, "outer");
    await tap(tab, "#share");
    await h1Is(tab, "middle");
    assertEqual(await shellPath(tab), pathOf(middle.link), "the tab is at the middle share");
    await tap(tab, "#share");
    await h1Is(tab, "inner");
    assertEqual(await shellPath(tab), link, "the tab is at the inner share");
    await tab.evaluate("history.back()");
    await h1Is(tab, "middle");
    await tab.evaluate("history.back()");
    await h1Is(tab, "outer");
    assertEqual(await shellPath(tab), pathOf(outer.link), "Back returns to the outer share");

    ctx.log("a click of a script, and a page of the site's own");
    await inFrame(tab, "doc.querySelector('#share').click()");
    await Bun.sleep(1500);
    assertEqual((await shellPath(tab)).startsWith(pathOf(outer.link)), true, "a script's click leaves the tab where it is");
    await tab.goto(outer.link);
    await h1Is(tab, "outer");
    await tap(tab, "#own");
    await Bun.sleep(1500);
    assertEqual((await shellPath(tab)).startsWith(pathOf(outer.link)), true, "/share/photos/ is a page of the outer share");

    ctx.log("the web app shared: a script goes to a share in it");
    const app = await ctx.provider("app", ["port", new URL(ctx.webUrl).port]);
    await tab.goto(app.link);
    await loaded(tab);
    await moveByScript(tab, link);
    assertEqual((await standIn(tab)).includes("Open this share"), true, "the link shows in place of a blank page");
    assertEqual(
      await until("its style sheet is there", () =>
        inFrame<boolean>(
          tab,
          "win.getComputedStyle(doc.querySelector('#message')).position === 'fixed' && !doc.querySelector('#wait').classList.contains('on')",
        ),
      ),
      true,
      "styled, and with no ring",
    );
    assertEqual((await shellPath(tab)).startsWith(pathOf(app.link)), true, "the tab stays at the outer share");
    await inFrame(tab, "doc.querySelector('#message a').click()");
    await Bun.sleep(1500);
    await standIn(tab);
    assertEqual((await shellPath(tab)).startsWith(pathOf(app.link)), true, "a script's click on it stays in the frame");
    await tap(tab, "#message a");
    await h1Is(tab, "inner");
    assertEqual(await shellPath(tab), link, "a click of the person opens it");

    ctx.log("a wrong address");
    await tab.goto(app.link);
    await loaded(tab);
    await moveByScript(tab, "/share/photos/");
    assertEqual((await standIn(tab)).includes("Go to the app"), true, "a wrong address says so, and leads to the app");
  },
} satisfies Scenario;
