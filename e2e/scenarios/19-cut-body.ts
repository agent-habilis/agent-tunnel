import type { Page } from "../lib/browser";
import type { Scenario } from "../lib/scenario";
import { shareFromHome } from "../lib/setup";
import { h1Is, inFrame, onWebRtc } from "../lib/viewer";
import { assertEqual } from "../lib/wait";

/** What the shared site gets when it reads `path` to its end. */
const read = (viewer: Page, path: string) =>
  inFrame<string>(
    viewer,
    `win.fetch(${JSON.stringify(path)}, { cache: 'no-store' })
      .then((response) => response.arrayBuffer())
      .then((body) => 'complete, ' + body.byteLength + ' bytes', () => 'failed')`,
  );

/** A local server whose `/cut` closes after 64 KiB of the 1 MB that it announced. */
function cuttingServer() {
  return Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      data(socket, request) {
        if (String(request).startsWith("GET /cut ")) {
          socket.write("HTTP/1.1 200 OK\r\ncontent-type: application/octet-stream\r\ncontent-length: 1000000\r\n\r\n");
          socket.write(new Uint8Array(65536));
        } else {
          socket.write(
            "HTTP/1.1 200 OK\r\ncontent-type: text/html\r\ncontent-length: 13\r\nconnection: close\r\n\r\n<h1>port</h1>",
          );
        }
        socket.end();
      },
    },
  });
}

/** A live folder with 1 file whose read fails after its first 64 KiB. */
const SETUP = `(async () => {
  const root = await navigator.storage.getDirectory()
  const dir = await root.getDirectoryHandle('cut-site', { create: true })
  const writable = await (await dir.getFileHandle('index.html', { create: true })).createWritable()
  await writable.write('<h1>tab</h1>')
  await writable.close()
  const stream = () => {
    let sent = false
    return new ReadableStream({
      pull(controller) {
        if (sent) controller.error(new Error('the file changed'))
        else controller.enqueue(new Uint8Array(65536))
        sent = true
      },
    })
  }
  const cut = { name: 'cut.bin', size: 1000000, lastModified: 0, slice: () => ({ stream }) }
  window.showDirectoryPicker = async () => ({
    getDirectoryHandle: (name) => dir.getDirectoryHandle(name),
    getFileHandle: async (name) => name === 'cut.bin' ? { getFile: async () => cut } : dir.getFileHandle(name),
    entries: () => dir.entries(),
  })
})()`;

export default {
  name: "cut-body",
  checks: "a body that stops early fails in the viewer, from a port provider and from a tab",
  chromeOnly: "it stubs showDirectoryPicker, which only Chrome has",
  async run(ctx) {
    const viewerChrome = await ctx.chrome("viewer");
    const viewer = await viewerChrome.page();

    const server = cuttingServer();
    try {
      const provider = await ctx.provider("provider", ["port", `127.0.0.1:${server.port}`]);
      await viewer.goto(provider.link);
      await h1Is(viewer, "port");
      await onWebRtc(viewer);
      assertEqual(await read(viewer, "./cut"), "failed", "a cut body from a port provider");
      await provider.proc.waitFor(/cut its answer/);
    } finally {
      server.stop(true);
    }

    const tab = await (await ctx.chrome("provider")).page();
    const link = await shareFromHome(ctx, tab, "#share-folder", SETUP);
    await viewer.goto(link);
    await h1Is(viewer, "tab");
    await onWebRtc(viewer);
    assertEqual(await read(viewer, "./cut.bin"), "failed", "a cut body from a tab provider");
  },
} satisfies Scenario;
