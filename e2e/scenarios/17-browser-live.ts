import type { Scenario } from "../lib/scenario";
import { shareFromHome } from "../lib/setup";
import { frameFetch, h1Is, inFrame, onWebRtc } from "../lib/viewer";
import { assert, assertEqual } from "../lib/wait";

const BIG_BYTES = 5_000_000;

/**
 * Headless Chrome has no folder picker to click, so `showDirectoryPicker` returns a folder of the
 * origin private file system: a real `FileSystemDirectoryHandle`, on the real code path.
 */
const SETUP = `(async () => {
  const root = await navigator.storage.getDirectory()
  const dir = await root.getDirectoryHandle('live-site', { create: true })
  const write = async (name, data) => {
    const writable = await (await dir.getFileHandle(name, { create: true })).createWritable()
    await writable.write(data)
    await writable.close()
  }
  await write('index.html', '<h1>version 1</h1>')
  await write('big.bin', new Uint8Array(${BIG_BYTES}))
  window.writeLive = write
  const notes = await dir.getDirectoryHandle('notes', { create: true })
  await (await (await notes.getFileHandle('a.txt', { create: true })).createWritable()).close()
  window.addNote = async (name) => (await (await notes.getFileHandle(name, { create: true })).createWritable()).close()
  window.showDirectoryPicker = async () => dir
})()`;

export default {
  name: "browser-live",
  checks: "a live folder from a tab: each request reads the file as it is now; 5 MB arrive; 404; live listing",
  chromeOnly: "it stubs showDirectoryPicker, which only Chrome has",
  async run(ctx) {
    const [providerChrome, viewerChrome] = await Promise.all([ctx.chrome("provider"), ctx.chrome("viewer")]);
    const provider = await providerChrome.page();
    const link = await shareFromHome(ctx, provider, "#share-folder", SETUP);
    const mode = await provider.evaluate<string>(`document.querySelector('#mode').textContent`);
    assert(mode.startsWith("Live"), `the dashboard labels a picked folder live (got ${mode})`);

    const viewer = await viewerChrome.page();
    await viewer.goto(link);
    await h1Is(viewer, "version 1");
    await onWebRtc(viewer);

    // Nothing is pushed: the next request reads the file as it is on disk now.
    await provider.evaluate(`window.writeLive('index.html', '<h1>version 2</h1>')`);
    await inFrame(viewer, "win.location.reload()");
    await h1Is(viewer, "version 2");
    const after = await frameFetch(viewer, "./", { cache: "no-store" });
    assertEqual(after.text, "<h1>version 2</h1>", "an edit on the provider shows on the next request");

    const started = Date.now();
    const big = await frameFetch(viewer, "./big.bin", { cache: "no-store" });
    const ms = Date.now() - started;
    ctx.log(`5 MB in ${ms} ms (${((big.bytes * 8) / ms / 1000).toFixed(1)} Mbit/s)`);
    assertEqual([big.status, big.bytes], [200, BIG_BYTES], "the viewer gets all 5 MB of a live file");

    assertEqual((await frameFetch(viewer, "./nope.css")).status, 404, "a missing file is 404");

    const before = await frameFetch(viewer, "./notes/", { cache: "no-store" });
    await provider.evaluate(`window.addNote('b.txt')`);
    const notes = await frameFetch(viewer, "./notes/", { cache: "no-store" });
    assert(before.text.includes("a.txt") && !before.text.includes("b.txt"), "the listing shows the first note only");
    assert(notes.text.includes("b.txt"), "a live listing shows a file added on disk");
  },
} satisfies Scenario;
