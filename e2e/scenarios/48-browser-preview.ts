import type { Page } from "../lib/chrome";
import type { Scenario } from "../lib/scenario";
import { sampleFolder, shareFromApp } from "../lib/setup";
import { barSays, sampleRenders } from "../lib/viewer";
import { assert, assertEqual, until } from "../lib/wait";

/** A phone, for the page: no hover, and a finger. */
async function asPhone(page: Page) {
  await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 780, deviceScaleFactor: 2, mobile: true });
  await page.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  const features = [
    { name: "hover", value: "none" },
    { name: "pointer", value: "coarse" },
  ];
  await page.send("Emulation.setEmulatedMedia", { features });
}

/** `expression` in the page of the share, in the viewer in the layer: `doc` is its document. */
const inShare = <T>(page: Page, expression: string) =>
  page.evaluate<T>(`(() => {
    const viewer = document.querySelector('#share-preview iframe')?.contentDocument
    const doc = viewer?.querySelector('#site')?.contentDocument
    return doc ? (${expression}) : null
  })()`);

const isOpen = (page: Page) => page.evaluate<boolean>("!!document.querySelector('#share-preview')?.open");
const click = (page: Page, selector: string) =>
  page.send("Runtime.evaluate", { expression: `document.querySelector('${selector}').click()`, userGesture: true });

export default {
  name: "browser-preview",
  checks: "on a phone, Open shows the share over the app; Close, Back and Escape close it, and the share runs on",
  async run(ctx) {
    const [sharerChrome, viewerChrome] = await Promise.all([ctx.chrome("sharer"), ctx.chrome("viewer")]);
    const sharer = await sharerChrome.page();
    await asPhone(sharer);
    const link = await shareFromApp(ctx, sharer, "#share-folder", sampleFolder());
    await sharer.evaluate("window.__sameDocument = true");
    const steps = await sharer.evaluate<number>("history.length");
    const viewers = () => sharer.evaluate<string>("document.querySelector('#st-viewers').textContent");

    const open = async () => {
      await sharer.evaluate("document.querySelector('#open').focus()");
      await click(sharer, "#open");
      await until("the share is over the app", () => inShare<boolean>(sharer, "!!doc.querySelector('h1')"));
      assert(await isOpen(sharer), "the layer is open");
    };
    const closed = async (how: string) => {
      await until(`${how} closes the layer`, async () => !(await isOpen(sharer)));
      await until("its page is gone", () => sharer.evaluate<boolean>("!document.querySelector('#share-preview')"));
      const now = await sharer.evaluate(`({
        same: window.__sameDocument === true,
        path: location.pathname,
        link: document.querySelector('#link')?.value,
        focus: document.activeElement?.id,
        layer: !!history.state?.agentTunnelLayer,
      })`);
      assertEqual(now, { same: true, path: "/app", link, focus: "open", layer: false }, `the app as before, after ${how}`);
    };

    ctx.log("Close");
    await open();
    assertEqual(await sharer.evaluate("document.activeElement.id"), "preview-close", "the focus is in the layer");
    const size = await sharer.evaluate<{ width: number; height: number; bottom: number }>(
      "(({ width, height, bottom }) => ({ width, height, bottom }))(document.querySelector('#preview-close').getBoundingClientRect())",
    );
    assert(
      size.height >= 44 && size.width >= 44 && size.bottom > 700,
      `Close is large, and at the bottom: ${JSON.stringify(size)}`,
    );
    await Bun.sleep(2500);
    assertEqual(await viewers(), "0", "the sharer is no viewer");
    await click(sharer, "#preview-close");
    await closed("Close");
    await Bun.sleep(2500);
    assertEqual(await viewers(), "0", "nor after it");

    ctx.log("Back");
    await open();
    await sharer.evaluate("history.back()");
    await closed("Back");
    await Bun.sleep(2500);
    assertEqual(await viewers(), "0", "a short look is no viewer too");

    ctx.log("a link that asks for the whole tab");
    await open();
    await inShare(
      sharer,
      "(() => { const link = doc.createElement('a'); link.href = '/'; link.target = '_top'; doc.body.append(link); link.click() })()",
    );
    await Bun.sleep(1000);
    assert(await sharer.evaluate<boolean>("window.__sameDocument === true"), "the app is still there, and the share with it");
    await click(sharer, "#preview-close");
    await closed("Close");

    ctx.log("Escape");
    await open();
    for (const type of ["keyDown", "keyUp"]) {
      await sharer.send("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    }
    await closed("Escape");

    ctx.log("Close after 2 pages in the share");
    await open();
    const home = await inShare<string>(sharer, "doc.location.pathname");
    await inShare(sharer, "doc.querySelector('a[href*=\"docs\"]').click()");
    await until("another page of the share", () =>
      inShare<boolean>(sharer, `doc.location.pathname !== '${home}' && doc.readyState === 'complete'`),
    );
    await click(sharer, "#preview-close");
    await closed("Close");
    assert((await sharer.evaluate<number>("history.length")) >= steps, "the app is still in the history");

    ctx.log("a viewer is counted, with the layer open too");
    await open();
    const viewer = await viewerChrome.page();
    await viewer.goto(link);
    await sampleRenders(viewer);
    await barSays(viewer, "connected");
    await until("1 viewer", async () => (await viewers()) === "1");
    await Bun.sleep(1500);
    assertEqual(await viewers(), "1", "and only 1");

    ctx.log("a computer: a tab of its own");
    await click(sharer, "#preview-close");
    await closed("Close");
    await sharer.send("Emulation.setEmulatedMedia", { features: [] });
    await sharer.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    const kept = await sharer.evaluate<boolean>(`(() => {
      let prevented = null
      addEventListener('click', (event) => { prevented = event.defaultPrevented; event.preventDefault() }, { once: true })
      document.querySelector('#open').click()
      return prevented === false && document.querySelector('#open').target === '_blank'
    })()`);
    assert(kept, "Open is the browser's own new tab");
    assertEqual(await isOpen(sharer), false, "with no layer");
  },
} satisfies Scenario;
