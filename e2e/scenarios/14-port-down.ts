import type { Scenario } from "../lib/scenario";
import { h1Is, inFrame, onWebRtc } from "../lib/viewer";
import { assert, freePort, until } from "../lib/wait";
import { localApp } from "../lib/port-app";

export default {
  name: "port-down",
  checks: "no server on the port gets a 502 page; once it starts, a reload shows it",
  async run(ctx) {
    const port = freePort();
    const provider = await ctx.provider("provider", ["port", String(port)]);
    assert(provider.proc.printed(new RegExp(`nothing answers on localhost:${port} yet`)), "the provider warns at start");
    const tab = await (await ctx.browser("viewer")).page();
    await tab.goto(provider.link);
    await until("the frame shows the 502 page", () =>
      inFrame<boolean>(tab, `(doc.body?.innerText ?? '').includes('nothing answers on localhost:${port}')`),
    );
    await onWebRtc(tab);

    ctx.log("start the server, then reload");
    await localApp(ctx, port);
    await inFrame(tab, "win.location.reload()");
    await h1Is(tab, "Port home");
  },
} satisfies Scenario;
