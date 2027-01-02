import { readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Page } from "../lib/chrome";
import { markedEnv } from "../lib/sandbox";
import type { Context, Scenario } from "../lib/scenario";
import { h1Is, inFrame } from "../lib/viewer";
import { assert, assertEqual, holds, until } from "../lib/wait";

/** Bigger than any buffer on the way to the browser's save. */
const ZIP_BYTES = 8 * 1024 * 1024;
const SLOW_MS = 4000;

const PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj
trailer<</Root 1 0 R>>
%%EOF
`;

/** The loading signs of the shell's own page. */
const SIGNS = "document.querySelectorAll('#wait.on').length";
const FRAME_PATH = "doc.location.pathname";

/** A tab that saves into an empty folder, and that folder. */
async function savingPage(ctx: Context, name: string): Promise<{ page: Page; downloads: string }> {
  const chrome = await ctx.chrome(name);
  const page = await chrome.page();
  const downloads = ctx.folder(`${name}-downloads`);
  await page.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
  return { page, downloads };
}

/** The link saves `file` whole, then the frame shows the list of its folder. */
async function savedThenListed(ctx: Context, name: string, link: string, file: string) {
  const { page, downloads } = await savingPage(ctx, name);
  await page.goto(link + file);
  await until(`${file} is saved`, () => readdirSync(downloads).includes(file));
  assertEqual(statSync(join(downloads, file)).size, ZIP_BYTES, `${file} is saved whole`);
  await h1Is(page, "Index of /");
  await until("no loading sign is left", async () => (await page.evaluate<number>(SIGNS)) === 0);
  assertEqual(readdirSync(downloads), [file], "saved once");
}

/** The link's own page is shown, and stays. */
async function staysShown(page: Page, link: string, path: string) {
  await page.goto(link + path);
  await until(`the frame shows ${path}`, () => inFrame<boolean>(page, `${FRAME_PATH}.endsWith('/${path}')`));
  await holds(
    async () => (await inFrame<boolean>(page, `${FRAME_PATH}.endsWith('/${path}')`)) === true,
    `${path} stays shown`,
    SLOW_MS + 1000,
  );
}

/** The link of a share of `path` alone, from `agent-tunnel mcp`, which holds it until `stop`. */
async function fileShare(ctx: Context, path: string): Promise<{ link: string; stop: () => Promise<number> }> {
  const server = Bun.spawn([ctx.opts.binary, "mcp", "--web-url", ctx.webUrl], {
    env: markedEnv(ctx.opts.runId),
    stdin: "pipe",
    stdout: "pipe",
    stderr: "ignore",
  });
  const send = (message: object) => {
    server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    server.stdin.flush();
  };
  send({
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1" } },
  });
  send({ method: "notifications/initialized" });
  send({ id: 2, method: "tools/call", params: { name: "share_folder", arguments: { path } } });
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of server.stdout) {
    text += decoder.decode(chunk, { stream: true });
    const reply = text
      .split("\n")
      .slice(0, -1)
      .find((line) => JSON.parse(line).id === 2);
    if (!reply) continue;
    const { link } = JSON.parse(JSON.parse(reply).result.content[0].text) as { link: string };
    return {
      link,
      stop: () => {
        server.stdin.end();
        return server.exited;
      },
    };
  }
  throw new Error(`agent-tunnel mcp ended with no link: ${text}`);
}

export default {
  name: "saved-link",
  checks: "a link to a file the browser saves shows its folder's list behind the save; a file it shows stays shown",
  timeoutMs: 240_000,
  async run(ctx) {
    const files = ctx.folder("files", { "doc.pdf": PDF });
    const zip = new Uint8Array(ZIP_BYTES).map((_, i) => (i * 31) % 251);
    writeFileSync(join(files, "big.zip"), zip);

    ctx.log("a folder share");
    const folder = await ctx.provider("folder", ["folder", files]);
    await savedThenListed(ctx, "folder-zip", folder.link, "big.zip");

    ctx.log("a file share: the link is to the file itself");
    const alone = await fileShare(ctx, join(files, "big.zip"));
    try {
      assert(alone.link.endsWith("/big.zip"), `the link names the file: ${alone.link}`);
      await savedThenListed(ctx, "file-zip", alone.link.slice(0, -"big.zip".length), "big.zip");
    } finally {
      await alone.stop();
    }

    ctx.log("a PDF stays");
    const { page } = await savingPage(ctx, "shown");
    await staysShown(page, folder.link, "doc.pdf");

    ctx.log("a port: a slow image, a slow redirect to a page, and one to a file");
    const app = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const { pathname } = new URL(request.url);
        const html = (body: string) => new Response(`<!doctype html>${body}`, { headers: { "content-type": "text/html" } });
        if (pathname === "/slow-image.html") return html('<h1>Slow image</h1><img src="slow.png">');
        if (pathname === "/moved") return Response.redirect("/late.html", 302);
        if (pathname === "/get") return Response.redirect("/late.zip", 302);
        if (pathname === "/") return html("<h1>Home</h1>");
        await Bun.sleep(SLOW_MS);
        if (pathname === "/late.html") return html("<h1>Late</h1>");
        if (pathname === "/late.zip") return new Response(zip, { headers: { "content-type": "application/zip" } });
        return new Response(null, { status: 404 });
      },
    });
    await ctx.adopt(app);
    const port = await ctx.provider("port", ["port", String(app.port)]);

    await staysShown(page, port.link, "slow-image.html");

    await page.goto(port.link + "moved");
    await h1Is(page, "Late");
    await holds(async () => (await inFrame<string>(page, FRAME_PATH))?.endsWith("/late.html") === true, "the page stays");

    const redirected = await savingPage(ctx, "redirected");
    await redirected.page.goto(port.link + "get");
    await until("the file is saved", () => readdirSync(redirected.downloads).includes("late.zip"));
    await h1Is(redirected.page, "Home");
  },
} satisfies Scenario;
