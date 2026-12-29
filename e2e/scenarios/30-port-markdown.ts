import type { Scenario } from "../lib/scenario";
import { floatingStatus, h1Is, inFrame, tap } from "../lib/viewer";
import { assert, assertEqual, until } from "../lib/wait";

const HOME = `<!doctype html><html><head><meta charset="utf-8"></head><body><h1>Port</h1>
<style>div { display: none !important } * { color: rgb(1, 2, 3) !important }</style>
<p><a id="md" href="doc.md">md</a></p><p><a id="tab" href="doc.md" target="_blank" rel="noopener">tab</a></p><p><a id="html" href="rendered.md">html</a></p></body></html>`;

const root = (expression: string) =>
  `((root) => root && (${expression}))((doc.getElementById('agent-tunnel-file') ?? doc.querySelector('agent-tunnel-md'))?.shadowRoot)`;

export default {
  name: "port-markdown",
  checks: "a local server's Markdown renders, under its own strict policy and styles too; HTML at a .md path is left alone",
  async run(ctx) {
    const csp = { "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" };
    const app = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const { pathname } = new URL(request.url);
        const answer = (text: string, type: string, more = {}) =>
          new Response(text, { headers: { "content-type": `${type}; charset=utf-8`, ...more } });
        if (pathname === "/") return answer(HOME, "text/html", csp);
        if (pathname === "/doc.md") return answer("# Doc\n\n| a |\n| - |\n| 1 |\n", "text/markdown", csp);
        if (pathname === "/rendered.md") return answer("<h1>Rendered by the server</h1>", "text/html");
        return new Response("not found", { status: 404 });
      },
    });
    await ctx.adopt(app);
    const provider = await ctx.provider("provider", ["port", String(app.port)]);
    const chrome = await ctx.chrome("viewer");
    const page = await chrome.page();
    await page.goto(provider.link);
    await h1Is(page, "Port");

    await tap(page, "#md");
    const seen = () =>
      until("the file renders", () =>
        inFrame<{ title: string; color: string; cell: string } | null>(
          page,
          root(`root.querySelector('.md h1') && {
            title: root.querySelector('.md h1').textContent,
            color: win.getComputedStyle(root.querySelector('.md h1')).color,
            cell: win.getComputedStyle(root.querySelector('td')).paddingLeft,
          }`),
        ),
      );
    const expected = { title: "Doc", color: "rgb(255, 255, 255)", cell: "13px" };
    assertEqual(await seen(), expected, "in place, the server's styles do not reach the file");
    await inFrame(page, "void win.location.reload()");
    await until("the own page loads", () => inFrame<boolean>(page, "!!doc.querySelector('agent-tunnel-md')"));
    assertEqual(await seen(), expected, "as its own page too");

    await inFrame(page, "win.history.back()");
    await h1Is(page, "Port");
    await tap(page, "#tab");
    const tab = await chrome.openedPage("/doc.md");
    await tab.front();
    await floatingStatus(tab, "in a tab the site's link opened");
    await until("it renders there", () => inFrame<boolean>(tab, root("root.querySelector('.md h1')?.textContent === 'Doc'")));
    await tab.send("Page.close");
    await page.front();

    // With `window.open`, the new tab begins with a copy of this one's storage.
    ctx.log("a tab the site's script opened has a frame of its own");
    const frameId = "win.location.pathname.split('/')[4]";
    const ours = await inFrame<string>(page, frameId);
    await page.send("Runtime.evaluate", {
      expression: "void document.querySelector('#site').contentWindow.open('doc.md')",
      userGesture: true,
    });
    const opened = await chrome.openedPage("/doc.md");
    await opened.front();
    await floatingStatus(opened, "in a tab the site's script opened");
    const theirs = await inFrame<string>(opened, frameId);
    assert(theirs !== ours, `2 shells, 2 frames (${theirs} and ${ours})`);
    await opened.reload();
    await floatingStatus(opened, "after its refresh");
    assertEqual(await inFrame<string>(opened, frameId), theirs, "and it keeps its own");
    await opened.send("Page.close");
    await page.front();
    await tap(page, "#html");
    await h1Is(page, "Rendered by the server");

    // As a tab the system drops: its page ends with no `pagehide`, and comes back by a reload.
    ctx.log("a tab that was killed keeps its frame");
    const before = await inFrame<string>(page, frameId);
    void page.send("Page.crash");
    await Bun.sleep(1000);
    await page.send("Page.reload");
    await h1Is(page, "Rendered by the server");
    assertEqual(await inFrame<string>(page, frameId), before, "the same frame id");
    await inFrame(page, "win.history.back()");
    await h1Is(page, "Port");
  },
} satisfies Scenario;
