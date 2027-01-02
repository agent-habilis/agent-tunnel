// Reading a viewer: the shell page at `/share/<hash>/`, with its status bar and the shared site
// in the `#site` frame.

import { formatRate } from "../../web/src/client/utils/format/index.ts";
import type { Page } from "./chrome";
import { until } from "./wait";

/** The bar's rate text when no bytes move. */
export const IDLE_RATE = formatRate(0);

export type Bar = { state: string; detail: string; rate: string };

export function readBar(page: Page): Promise<Bar | null> {
  return page.evaluate<Bar | null>(`(() => {
    const bar = document.querySelector('#bar')
    if (!bar || !bar.querySelector('.detail')) return null
    return { state: bar.dataset.state, detail: bar.querySelector('.detail').textContent, rate: bar.querySelector('.rate')?.textContent ?? '' }
  })()`);
}

/** Wait until the bar says `state`, and return it. */
export function barSays(page: Page, state: string, timeoutMs?: number): Promise<Bar> {
  return until(
    `the bar says ${state}`,
    async () => {
      const bar = await readBar(page);
      return bar?.state === state && bar;
    },
    timeoutMs,
  );
}

/** Evaluate `expression` with `doc` and `win` bound to the frame's document and window. */
export function inFrame<T>(page: Page, expression: string): Promise<T> {
  return page.evaluate<T>(`(async () => {
    const doc = document.querySelector('#site')?.contentDocument
    const win = doc?.defaultView
    if (!doc || !win) return null
    return (${expression})
  })()`);
}

/** Wait until the frame shows a loaded page with this `<h1>`. */
export async function h1Is(page: Page, text: string): Promise<void> {
  try {
    await until(`the frame shows "${text}"`, () =>
      inFrame<boolean>(page, `doc.querySelector('h1')?.textContent === ${JSON.stringify(text)} && doc.readyState === 'complete'`),
    );
  } catch (error) {
    const seen = await inFrame<string>(
      page,
      `doc.location.pathname + ' | ' + doc.readyState + ' | ' + (doc.body?.innerText ?? '').slice(0, 120)`,
    ).catch(() => "nothing");
    throw new Error(`${(error as Error).message}; the frame shows ${seen}`, { cause: error });
  }
}

export const click = (page: Page, selector: string) => inFrame(page, `doc.querySelector(${JSON.stringify(selector)}).click()`);

/** Wait until the ring that opens a share has left: the page is seen, and takes clicks. */
export const pageIsSeen = (page: Page) =>
  until("the page is seen", () => page.evaluate<boolean>("!document.querySelector('#wait.opening')"));

/**
 * A real mouse click on `selector` in the frame, at its place on the screen: a user gesture, which
 * a click from a script is not, so the page may open a tab with it.
 */
export async function tap(page: Page, selector: string): Promise<void> {
  await pageIsSeen(page);
  const point = await page.evaluate<{ x: number; y: number }>(`(() => {
    const frame = document.querySelector('#site')
    const target = frame.contentDocument.querySelector(${JSON.stringify(selector)})
    target.scrollIntoView({ block: 'center' })
    const outer = frame.getBoundingClientRect()
    const inner = target.getBoundingClientRect()
    return { x: outer.left + inner.left + inner.width / 2, y: outer.top + inner.top + inner.height / 2 }
  })()`);
  for (const type of ["mousePressed", "mouseReleased"]) {
    await page.send("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
  }
}

/** The shell's path: the deep link that the address bar shows. */
export const shellPath = (page: Page) => page.evaluate<string>("location.pathname");

/** The frame's path, below `/share/_site/<hash>/<frame>/`. */
export const framePath = (page: Page) => inFrame<string>(page, "doc.location.pathname");

/** `fetch` from the frame, as the shared site would. */
export function frameFetch(page: Page, path: string, init: object = {}) {
  return inFrame<{ status: number; text: string; bytes: number; headers: Record<string, string> }>(
    page,
    `(async () => {
      const response = await win.fetch(${JSON.stringify(path)}, ${JSON.stringify(init)})
      const bytes = new Uint8Array(await response.clone().arrayBuffer()).length
      return {
        status: response.status,
        text: bytes < 100_000 ? await response.text() : '',
        bytes,
        headers: Object.fromEntries(response.headers),
      }
    })()`,
  );
}

export type SampleHome = { h1: string; color: string; script: string; imageWidth: number };

/** The h1 color of the sample site's CSS. */
export const SAMPLE_COLOR = "rgb(214, 90, 49)";

/** Wait until the sample site's home renders with its CSS, its JS and its image. */
export function sampleRenders(page: Page): Promise<SampleHome> {
  return until("the sample renders with its CSS, JS and image", () =>
    inFrame<SampleHome | false>(
      page,
      `(() => {
        const h1 = doc.querySelector('h1')
        const image = doc.querySelector('#gradient')
        const home = {
          h1: h1?.textContent ?? '',
          color: h1 ? win.getComputedStyle(h1).color : '',
          script: doc.body?.dataset.script ?? '',
          imageWidth: image?.complete ? image.naturalWidth : 0,
        }
        return home.color === ${JSON.stringify(SAMPLE_COLOR)} && home.script === 'ran' && home.imageWidth === 256 && home
      })()`,
    ),
  );
}

/** Once connected: the floating status is there, and nothing is over it. */
export async function floatingStatus(page: Page, when: string): Promise<void> {
  await until(`the floating status is on top ${when}`, () =>
    page.evaluate<boolean>(`(() => {
      const bar = document.querySelector('#bar')
      if (!bar || bar.dataset.state !== 'connected') return false
      const rect = bar.getBoundingClientRect()
      return rect.width > 0 && bar.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
    })()`),
  );
}
