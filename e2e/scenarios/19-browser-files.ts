import type { Scenario } from "../lib/scenario";
import { shareFromHome } from "../lib/setup";
import { frameFetch, h1Is } from "../lib/viewer";
import { assert, assertEqual } from "../lib/wait";

/**
 * Headless Chrome has no file picker to click, so `showOpenFilePicker` returns files of the origin
 * private file system: real `FileSystemFileHandle`s, on the real code path. `only.txt` is in the
 * folder and not in the pick.
 */
const SETUP = `(async () => {
  const root = await navigator.storage.getDirectory()
  const dir = await root.getDirectoryHandle('picked-files', { create: true })
  const write = async (name, data) => {
    const handle = await dir.getFileHandle(name, { create: true })
    const writable = await handle.createWritable()
    await writable.write(data)
    await writable.close()
    return handle
  }
  const picked = [
    await write('index.html', '<h1>a page</h1>'),
    await write('notes.txt', 'version 1'),
    await write('.env', 'KEY=1'),
  ]
  await write('only.txt', 'not picked')
  window.writePicked = write
  window.showOpenFilePicker = async (options) => (options.multiple ? picked : picked.slice(0, 1))
})()`;

export default {
  name: "browser-files",
  checks: "picked files from a tab: the root lists them all, dot names too; each is at its name, live; the rest is 404",
  async run(ctx) {
    const [providerChrome, viewerChrome] = await Promise.all([ctx.chrome("provider"), ctx.chrome("viewer")]);
    const provider = await providerChrome.page();
    const link = await shareFromHome(ctx, provider, "#share-file", SETUP);
    const mode = await provider.evaluate<string>(`document.querySelector('#mode').textContent`);
    assert(mode.startsWith("Live"), `the dashboard labels picked files live (got ${mode})`);

    const viewer = await viewerChrome.page();
    await viewer.goto(link);
    // The listing, though an index.html was picked: it is 1 more row.
    await h1Is(viewer, "Index of /");
    const root = await frameFetch(viewer, "./", { cache: "no-store" });
    for (const name of ["index.html", "notes.txt", ".env"]) {
      assert(root.text.includes(`<span class="name">${name}</span>`), `the root lists ${name}`);
    }
    assert(!root.text.includes("only.txt"), "a file that was not picked is not listed");

    assertEqual((await frameFetch(viewer, "./index.html")).text, "<h1>a page</h1>", "a picked file is at its name");
    assertEqual((await frameFetch(viewer, "./only.txt")).status, 404, "a file that was not picked is 404");

    // Nothing is pushed: the next request reads the file as it is on disk now.
    await provider.evaluate(`window.writePicked('notes.txt', 'version 2')`);
    const notes = await frameFetch(viewer, "./notes.txt", { cache: "no-store" });
    assertEqual(notes.text, "version 2", "an edit on the provider shows on the next request");
  },
} satisfies Scenario;
