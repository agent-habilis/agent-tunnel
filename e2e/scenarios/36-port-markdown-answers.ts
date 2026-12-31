import { readdirSync } from "node:fs";

import type { Scenario } from "../lib/scenario";
import { h1Is, inFrame } from "../lib/viewer";
import { assert, assertEqual, until } from "../lib/wait";

/** The loading signs of the shell's own page. */
const SIGNS = "document.querySelectorAll('#wait.on').length";

const markdown = (body: BodyInit, more: Record<string, string> = {}) =>
  new Response(body, { headers: { "content-type": "text/markdown; charset=utf-8", ...more } });

export default {
  name: "port-markdown-answers",
  checks: "a slow file takes no 2nd click, one that never comes lets go, an attachment downloads, and a broken body says so",
  async run(ctx) {
    const asked: string[] = [];
    const slow = Promise.withResolvers<void>();
    const app: ReturnType<typeof Bun.serve> = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      // Bun drops a quiet request after 10 s, and one here is to stay quiet.
      idleTimeout: 0,
      async fetch(request) {
        const { pathname } = new URL(request.url);
        asked.push(pathname);
        if (pathname === "/") {
          return new Response(
            '<!doctype html><h1>Home</h1><a id="slow" href="docs/slow.md">s</a> <a id="saved" href="saved.md">d</a> <a id="broken" href="broken.md">b</a> <a id="never" href="docs/never.md">n</a>',
            { headers: { "content-type": "text/html" } },
          );
        }
        if (pathname === "/docs/slow.md") {
          await slow.promise;
          return markdown("# Slow");
        }
        if (pathname === "/docs/never.md") return new Promise<Response>(() => {});
        if (pathname === "/saved.md") return markdown("# Saved\n", { "content-disposition": 'attachment; filename="saved.md"' });
        if (pathname === "/broken.md") {
          return markdown(
            new ReadableStream({
              async start(controller) {
                controller.enqueue(new TextEncoder().encode("# Half"));
                await Bun.sleep(100);
                controller.error(new Error("broke off"));
              },
            }),
          );
        }
        return new Response("not found", { status: 404 });
      },
    });
    await ctx.adopt(app);
    const provider = await ctx.provider("provider", ["port", String(app.port)]);
    const chrome = await ctx.chrome("viewer");
    const page = await chrome.page();
    await page.goto(provider.link);
    await h1Is(page, "Home");
    const layer = () =>
      inFrame<string | null>(
        page,
        "((host) => host && (host.shadowRoot?.querySelector('article h1')?.textContent ?? host.textContent))(doc.getElementById('agent-tunnel-file'))",
      );
    const click = (id: string) => inFrame(page, `doc.getElementById('${id}').click()`);

    ctx.log("a 2nd click while a file loads");
    await click("slow");
    await until("the file is asked for", async () => asked.includes("/docs/slow.md"));
    await click("slow");
    slow.resolve();
    await until("it shows", async () => (await layer()) === "Slow");
    assert(!asked.includes("/docs/docs/slow.md"), `the link did not resolve against the file (${asked})`);
    assertEqual(asked.filter((path) => path === "/docs/slow.md").length, 1, "asked once");
    await inFrame(page, "win.history.back()");
    await until("it closes", async () => (await layer()) === null);

    ctx.log("a file that never comes");
    await click("never");
    await until("the file is asked for", async () => asked.includes("/docs/never.md"));
    await Bun.sleep(11_000);
    await click("broken");
    await until("the click works", () => asked.includes("/broken.md") || asked.includes("/docs/broken.md"));
    assert(!asked.includes("/docs/broken.md"), `from the address before (${asked})`);
    await until("its file shows", async () => (await layer())?.startsWith("The file did not open") === true);
    await inFrame(page, "win.history.back()");
    await until("it closes", async () => (await layer()) === null);

    ctx.log("an attachment");
    await inFrame(
      page,
      "doc.addEventListener('click', (event) => { const a = event.target; if (a.download) { event.preventDefault(); fetch(a.href).then((r) => r.text()).then((text) => (win.__saved = [a.download, text])) } }, true)",
    );
    await click("saved");
    await until("it is saved", () => inFrame<boolean>(page, "!!win.__saved"));
    assertEqual(await inFrame(page, "win.__saved"), ["saved.md", "# Saved\n"], "the file, under its name");
    await until("the page is back", () =>
      inFrame<boolean>(page, "!doc.getElementById('agent-tunnel-file') && !win.location.pathname.endsWith('.md')"),
    );

    ctx.log("a body that breaks off");
    await click("broken");
    await until("it says so", async () => (await layer())?.startsWith("The file did not open") === true);

    // The frame never loads a page of it: the sign of a link's first load must not stay for it.
    ctx.log("a link to an attachment");
    const downloads = ctx.folder("downloads", {});
    await page.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
    await page.goto(`${provider.link}saved.md`);
    await h1Is(page, "Home");
    await until("it is saved", async () => readdirSync(downloads).includes("saved.md"));
    // The ring has its second to finish, and the frame goes to the folder after one.
    await until("no sign is left", async () => (await page.evaluate<number>(SIGNS)) === 0);
    await Bun.sleep(1000);
    assertEqual(page.downloads, ["saved.md"], "saved once");
    assertEqual(readdirSync(downloads), ["saved.md"], "nothing else in the folder");

    ctx.log("a viewer that can not start");
    await page.send("Network.enable");
    await page.send("Network.setCacheDisabled", { cacheDisabled: true });
    await page.send("Network.setBlockedURLs", { urls: ["*.wasm"] });
    await page.goto(`${provider.link}docs/slow.md`);
    await Bun.sleep(2000);
    assertEqual(await page.evaluate(SIGNS), 0, "no sign spins for it");
  },
} satisfies Scenario;
