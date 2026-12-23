import type { Scenario } from "../lib/scenario";
import { click, framePath, h1Is, inFrame, onWebRtc } from "../lib/viewer";
import { assert, until } from "../lib/wait";
import { localApp } from "../lib/port-app";

export default {
  name: "port-form-answer",
  checks: "a multipart form post with a submitter shows its own 200 page at the clean path, and a reload shows the form again",
  async run(ctx) {
    const app = await localApp(ctx);
    const provider = await ctx.provider("provider", ["port", String(app.port)]);
    const tab = await (await ctx.browser("viewer")).page();
    await tab.goto(`${provider.link.replace(/\/$/, "")}/survey`);
    await h1Is(tab, "Survey form");
    await onWebRtc(tab);

    ctx.log("send the form with its button: the answer is the page of the post");
    // A file input cannot get a value from a script. A DataTransfer sets it, as a user's pick does.
    await inFrame(
      tab,
      `(() => {
        const data = new win.DataTransfer()
        data.items.add(new win.File(['hello'], 'a.txt', { type: 'text/plain' }))
        doc.querySelector('input[type=file]').files = data.files
      })()`,
    );
    await click(tab, "#send");
    await h1Is(tab, "Got ada | café & co | go=yes | a.txt:hello");
    const path = await framePath(tab);
    assert(path.startsWith("/share/_site/") && path.endsWith("/survey"), `the answer shows the clean path (got ${path})`);
    await until(
      "the address bar has no answer id",
      async () => !(await tab.evaluate<string>("location.href")).includes("__post"),
    );

    ctx.log("reload: the page is a GET of the same path, so the form is back");
    await inFrame(tab, "win.location.reload()");
    await h1Is(tab, "Survey form");
  },
} satisfies Scenario;
