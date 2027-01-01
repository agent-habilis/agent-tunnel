// Checks of the sample site (`fixtures/site`) in a viewer. Shared by the scenarios of the native
// provider and of the browser provider, so both range implementations are covered.
//
// Each takes a viewer that shows the sample site's home, and leaves it on some other page.

import type { Page } from "./chrome";
import { click, floatingStatus, h1Is, inFrame, shellPath, tap } from "./viewer";
import { assert, assertEqual, until } from "./wait";

type Log = (message: string) => void;

export async function checkAudio(page: Page, log: Log) {
  await click(page, 'a[href="audio/"]');
  await h1Is(page, "Audio");
  const duration = await until("the audio has its duration", () =>
    inFrame<number>(page, `doc.querySelector('#audio').readyState >= 1 && doc.querySelector('#audio').duration`),
  );
  const seeked = await inFrame<number>(
    page,
    `new Promise((resolve) => {
      const audio = doc.querySelector('#audio')
      audio.addEventListener('seeked', () => resolve(audio.currentTime), { once: true })
      audio.currentTime = 25
    })`,
  );
  const range = await inFrame<{ status: number; bytes: number; contentRange: string }>(
    page,
    `(async () => {
      const response = await win.fetch('arpeggio.mp3', { headers: { range: 'bytes=1000-1999' } })
      return { status: response.status, bytes: (await response.arrayBuffer()).byteLength, contentRange: response.headers.get('content-range') }
    })()`,
  );
  log(`audio: ${duration.toFixed(1)} s, seeked to ${seeked.toFixed(1)} s, range ${range.status} ${range.contentRange}`);
  assert(Math.abs(duration - 30) < 0.5, `the audio loads its 30 s of metadata (got ${duration})`);
  assert(Math.abs(seeked - 25) < 0.5, `the audio seeks to 25 s (got ${seeked})`);
  assertEqual(range.status, 206, "a range request gets 206");
  assertEqual(range.bytes, 1000, "a range request gets just those bytes");
  assert(/^bytes 1000-1999\/\d+$/.test(range.contentRange), `content-range names the range (got ${range.contentRange})`);
}

export async function checkVideo(page: Page, log: Log) {
  await click(page, 'a[href="video/"]');
  await h1Is(page, "Video");
  const played = await until("the video plays past 1 s", () =>
    inFrame<{ width: number; time: number } | false>(
      page,
      `(() => {
        const video = doc.querySelector('#video')
        video.muted = true
        if (video.paused) void video.play().catch(() => {})
        return video.currentTime > 1 && { width: video.videoWidth, time: video.currentTime }
      })()`,
    ),
  );
  log(`video: ${played.width} px, at ${played.time.toFixed(1)} s`);
  assertEqual(played.width, 640, "the video plays at 640 px wide");
}

/** `open` opens a new tab of the same browser on a URL. */
export async function checkGallery(page: Page, open: (url: string) => Promise<Page>, log: Log) {
  const origin = await page.evaluate<string>("location.origin");
  const root = await shellPath(page);

  await click(page, 'a[href="gallery/"]');
  await h1Is(page, "Gallery");
  await until("the 6 thumbnails load", () =>
    inFrame<boolean>(
      page,
      `[...doc.querySelectorAll('.grid img')].filter((img) => img.complete && img.naturalWidth === 800).length === 6`,
    ),
  );
  await click(page, 'a[href="cellular.html"]');
  await h1Is(page, "Cellular automaton");
  const photo = await until("the detail image loads", () => inFrame<number>(page, `doc.querySelector('#photo').naturalWidth`));
  assertEqual(photo, 800, "a click opens the detail page with its image");

  log("the address bar and the title follow the frame");
  const detailPath = await until("the address bar follows the frame", async () => {
    const path = await shellPath(page);
    return path.endsWith("/gallery/cellular.html") && path;
  });
  assertEqual(detailPath, `${root}gallery/cellular.html`, "the address bar follows the frame");
  const title = await page.evaluate<string>("document.title");
  assert(title.startsWith("Cellular automaton"), `the tab title follows the page (got ${title})`);

  log("a refresh lands on the same page");
  await page.reload();
  await h1Is(page, "Cellular automaton");
  assertEqual(await shellPath(page), detailPath, "a refresh lands on the same page");

  log("Back returns to the gallery");
  await page.evaluate("history.back()");
  await h1Is(page, "Gallery");
  const back = await until("the address bar follows Back", async () => {
    const path = await shellPath(page);
    return path.endsWith("/gallery/") && path;
  });
  assertEqual(back, `${root}gallery/`, "Back returns to the gallery, and the address bar follows");

  log("a deep link opens on its page in a new tab");
  const shared = await open(`${origin}${root}gallery/mandelbrot.html`);
  await shared.front();
  await h1Is(shared, "Mandelbrot");
  assertEqual(await shellPath(shared), `${root}gallery/mandelbrot.html`, "a deep link opens on its page");
  await shared.close();
  await page.front();
}

/** `opened` finds the tab that a click opened, by the end of its URL. */
export async function checkListing(page: Page, opened: (suffix: string) => Promise<Page>, log: Log) {
  const root = await shellPath(page);
  assert(await page.evaluate<boolean>("!!document.querySelector('#bar')"), "a page of the site has the floating status over it");
  await click(page, 'a[href="files/"]');
  await h1Is(page, "Index of /files/");
  // A listing shows the status itself, in its 2 cards, and has no floating status over it.
  const cards = await until("the listing shows the status in its cards", () =>
    inFrame<{ label: string; path: string; name: string; figure: string; bars: number } | null>(
      page,
      `(() => {
        const cards = doc.querySelector('[data-agent-tunnel-status]')
        const text = (part) => cards.querySelector('[data-s="' + part + '"]').textContent
        return cards && !cards.hidden && text('label') === 'connected' && text('name') !== '—'
          ? { label: text('label'), path: text('path'), name: text('name'), figure: text('figure'), bars: cards.querySelectorAll('.bars i').length }
          : null
      })()`,
    ),
  );
  log(`the cards: ${cards.label}, ${cards.path}, ${cards.name}, ${cards.figure}`);
  assert(cards.path !== "" && cards.name !== "—" && cards.figure.endsWith("/s"), "the cards say the path, the name and the rate");
  assertEqual(cards.bars, 15, "the Transfer card has the 15 bars of the last minute");
  await until(
    "the floating status is gone from the listing",
    async () => !(await page.evaluate<boolean>("!!document.querySelector('#bar')")),
  );
  // The site's bar: its links leave the frame for the site itself, and the share stays open.
  const origin = await page.evaluate<string>("location.origin");
  const links = await inFrame<string[]>(
    page,
    `[...doc.querySelectorAll('.bar a')].map((link) => [link.textContent, link.href, link.target].join(' '))`,
  );
  assertEqual(
    links,
    [
      `agent-tunnel ${origin}/ _blank`,
      `Home ${origin}/ _blank`,
      `Docs ${origin}/docs _blank`,
      `App ${origin}/app _blank`,
    ],
    "the bar leads to the site that serves the share",
  );
  for (const to of ["/docs", "/app"]) {
    await tap(page, `.bar a[href="${to}"]`);
    const site = await opened(`${origin}${to}`);
    await until(`${to} of the site shows in its tab`, () => site.evaluate<boolean>("!!document.querySelector('.sitebar')"));
    assert(await site.evaluate<boolean>("window.top === window"), `${to} is not in a frame`);
    await site.close();
    await page.front();
  }
  await h1Is(page, "Index of /files/");
  const names = await inFrame<string[]>(page, `[...doc.querySelectorAll('.files .name')].map((name) => name.textContent)`);
  log(`files/ lists: ${names.join(", ")}`);
  assertEqual(
    names,
    [
      "Parent Directory",
      "docs/",
      "empty/",
      "café.txt",
      "data.json",
      "name with spaces.txt",
      "photo.jpg",
      "readme.txt",
      "sample.pdf",
      "table.csv",
    ],
    "the listing shows folders first, then files, without hidden names",
  );
  await click(page, 'a[href="docs/"]');
  await h1Is(page, "Index of /files/docs/");
  await click(page, 'a[href="deep/"]');
  await h1Is(page, "Index of /files/docs/deep/");
  await click(page, 'a[href="../"]');
  await h1Is(page, "Index of /files/docs/");
  assertEqual(await shellPath(page), `${root}files/docs/`, "Parent Directory goes 1 folder up");
  // A file opens in a tab of its own, as the browser shows any file; a folder opens in place.
  const targets = await inFrame<string[]>(page, `[...doc.querySelectorAll('.files a')].map((link) => link.target)`);
  assertEqual(targets, ["", "", "_blank", "_blank"], "the file rows open a tab, the folder rows do not");
  // A real click: the row itself has to open the tab.
  await tap(page, 'a[href="notes.txt"]');
  const tab = await opened("/files/docs/notes.txt");
  await until("the file shows in its tab", () => tab.evaluate<boolean>("(document.body?.innerText.length ?? 0) > 0"));
  assertEqual(
    await tab.evaluate<string>("document.contentType"),
    "text/plain",
    "the tab gets the file itself, not a page about it",
  );
  // A Markdown file shows rendered, in a shell of its own with the floating status.
  await tap(page, 'a[href="guide.md"]');
  const guide = await opened("/files/docs/guide.md");
  await until("the Markdown file shows rendered in its tab", () =>
    inFrame<boolean>(guide, `doc.querySelector('agent-tunnel-md')?.shadowRoot?.querySelector('.md h1')?.textContent === 'Guide'`),
  );
  await floatingStatus(guide, "in the Markdown file's tab");
  assertEqual(await shellPath(page), `${root}files/docs/`, "the listing stays where it was");
}

/**
 * The status: a 56 px glass circle in the bottom-left corner, over the shared site, which takes
 * the whole viewport. A click opens it into a panel with the state, the path or viewers, and the
 * rate; Escape folds it back. At each width, with its longest texts, the open panel stays on
 * screen, shows every part, and does not overflow.
 */
export async function checkBarLayout(page: Page, label: string, log: Log) {
  const longest = { state: "reconnecting", detail: "reconnecting in 15 s", rate: { digits: "999", unit: "MB/s" } };
  for (const width of [1024, 390, 320]) {
    await page.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: true });
    const box = (open: boolean) => `(() => {
      const bar = document.querySelector('#bar')
      const r = bar.getBoundingClientRect()
      const site = document.querySelector('#site')?.getBoundingClientRect()
      const shown = (part) => { const e = bar.querySelector(part); const b = e.getBoundingClientRect(); return getComputedStyle(e).display !== 'none' && b.width > 0 && b.right <= r.right + 0.5 }
      return {
        open: bar.dataset.open === ${open ? "'true'" : "'false'"},
        left: r.left, bottom: innerHeight - r.bottom, right: innerWidth - r.right, width: r.width, height: r.height,
        overflow: bar.scrollWidth > bar.clientWidth,
        site: site ? [site.width, site.height].join('x') === [innerWidth, innerHeight].join('x') : true,
        parts: ['.state-text', '.detail', '.rate'].filter(shown).length,
      }
    })()`;
    type Box = {
      open: boolean;
      left: number;
      bottom: number;
      right: number;
      width: number;
      height: number;
      overflow: boolean;
      site: boolean;
      parts: number;
    };
    const folded = await page.evaluate<Box>(box(false));
    assert(
      folded.open && Math.round(folded.width) === 56 && Math.round(folded.height) === 56,
      `the ${label} status is a 56 px circle at ${width} px (got ${folded.width}x${folded.height})`,
    );
    assert(
      Math.abs(folded.left - 12) < 1 && Math.abs(folded.bottom - 12) < 1,
      `the ${label} status sits 12 px from the bottom-left corner at ${width} px (got left ${folded.left}, bottom ${folded.bottom})`,
    );
    assert(folded.site, `the ${label} site takes the whole viewport at ${width} px`);

    await page.evaluate(`(() => {
      const bar = document.querySelector('#bar')
      const longest = ${JSON.stringify(longest)}
      bar.querySelector('.state-text').textContent = longest.state
      bar.querySelector('.detail').textContent = longest.detail
      // Into the Rate's 2 spans, so the unit box (as wide as the widest unit) is what is measured.
      bar.querySelector('.rate .rate-digits').textContent = longest.rate.digits
      bar.querySelector('.rate .rate-unit').textContent = longest.rate.unit
      bar.querySelector('.status-toggle').click()
    })()`);
    await Bun.sleep(600); // the open and the fold take 0.4 s
    const opened = await page.evaluate<Box>(box(true));
    log(
      `${label} status at ${width} px: open ${Math.round(opened.width)}x${Math.round(opened.height)}, ${opened.parts} parts${opened.overflow ? ", OVERFLOW" : ""}`,
    );
    assert(opened.open, `the ${label} status opens on a click at ${width} px`);
    assert(opened.right >= 0 && !opened.overflow, `the open ${label} status fits at ${width} px`);
    assertEqual(opened.parts, 3, `the open ${label} status shows the state, the detail and the rate at ${width} px`);

    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    // The fold takes 0.4 s: wait until it is a circle again, not a fixed time.
    await until(
      `Escape folds the ${label} status at ${width} px`,
      async () => {
        const after = await page.evaluate<Box>(box(false));
        return after.open && Math.round(after.width) === 56 && Math.round(after.height) === 56;
      },
      3_000,
    );
  }
  await page.send("Emulation.clearDeviceMetricsOverride");
}
