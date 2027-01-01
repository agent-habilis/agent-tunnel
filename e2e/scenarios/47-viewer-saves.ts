import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Page } from "../lib/chrome";
import type { Scenario } from "../lib/scenario";
import { inFrame } from "../lib/viewer";
import { assert, assertEqual, until } from "../lib/wait";

const ZIP = new Uint8Array(300_000).map((_, index) => (index * 31) % 251);
const PART = new Uint8Array(200_000).fill(7);
const PARTS = 6;
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** The message that stands in place of the page, or `null`. */
const message = (page: Page) =>
  page.evaluate(`(() => {
    const message = document.querySelector('#message')
    if (message?.dataset.message !== 'saved') return null
    return {
      title: message.querySelector('h1').textContent,
      file: message.querySelector('p').textContent,
      button: message.querySelector('button, a')?.textContent ?? null,
    }
  })()`);

const says = (page: Page) => until("the viewer says that the download started", () => message(page));

/** A link to a file that the browser saves: a message, in place of an empty page. */
export default {
  name: "viewer-saves",
  checks: "the link of a file that the browser saves says so, saves it once, and leads to the files of the folder",
  async run(ctx) {
    const site = join(ctx.dir, "site");
    const saves = join(ctx.dir, "saves");
    mkdirSync(join(site, "docs"), { recursive: true });
    mkdirSync(saves);
    writeFileSync(join(site, "docs", "a b.zip"), ZIP);
    // The list is asked for, as the folder has a page of its own.
    writeFileSync(join(site, "docs", "index.html"), "<!doctype html><h1>Own page</h1>");
    const saved = () => readdirSync(saves).sort();

    const provider = await ctx.provider("provider", ["folder", site]);
    const page = await (await ctx.chrome("viewer")).page();
    const allow = { behavior: "allow", downloadPath: saves };
    await page.send("Browser.setDownloadBehavior", allow);

    ctx.log("a file of a folder");
    await page.goto(new URL("docs/a%20b.zip", provider.link).href);
    assertEqual(await says(page), { title: "Download started", file: "a b.zip", button: "See the files" }, "the message");
    await until("the file is saved", () => existsSync(join(saves, "a b.zip")));
    assertEqual(hash(readFileSync(join(saves, "a b.zip"))), hash(ZIP), "the file is whole");

    ctx.log("its folder changes: no 2nd save");
    writeFileSync(join(site, "docs", "a b.zip"), ZIP);
    await Bun.sleep(2500);
    assertEqual(saved(), ["a b.zip"], "1 save");
    assert(await message(page), "the message stays");

    ctx.log("See the files");
    await page.evaluate("document.querySelector('#message button').click()");
    await until("the list has the file", () => inFrame<boolean>(page, "doc.body.innerText.includes('a b.zip')"));
    assertEqual(await message(page), null, "the message is gone");
    assertEqual(saved(), ["a b.zip"], "still 1 save");

    ctx.log("a slow file of a port: the message comes while the rest is on its way");
    let asked = 0;
    let sent = 0;
    const app = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const { pathname } = new URL(request.url);
        if (pathname === "/none") return new Response(null, { status: 204 });
        if (pathname !== "/slow") return new Response("not found", { status: 404 });
        asked++;
        const body = new ReadableStream({
          async start(controller) {
            for (sent = 0; sent < PARTS; sent++) {
              controller.enqueue(PART);
              await Bun.sleep(1000);
            }
            controller.close();
          },
        });
        const headers = { "content-type": "application/octet-stream", "content-disposition": 'attachment; filename="big.bin"' };
        return new Response(body, { headers });
      },
    });
    await ctx.adopt(app);
    const port = await ctx.provider("port", ["port", String(app.port)]);
    await page.goto(new URL("slow", port.link).href);
    assertEqual(await says(page), { title: "Download started", file: "big.bin", button: null }, "the message, with no list");
    assert(sent < PARTS, `it came before the end (${sent} of ${PARTS} parts)`);
    await until("the file is saved", () => existsSync(join(saves, "big.bin")), 20_000);
    assertEqual(readFileSync(join(saves, "big.bin")).length, PART.length * PARTS, "the file is whole");
    assertEqual(asked, 1, "the app was asked once");

    ctx.log("an answer with no file");
    await page.goto(new URL("none", port.link).href);
    await until("the ring is gone", () => page.evaluate<boolean>("!document.querySelector('#wait.on')"));
    await Bun.sleep(300);
    assertEqual(await message(page), null, "nothing is said of a download");
  },
} satisfies Scenario;
