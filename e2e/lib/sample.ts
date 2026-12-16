// Checks of the sample site (`fixtures/site`) in a viewer. Shared by the scenarios of the native
// provider and of the browser provider, so both range implementations are covered.
//
// Each takes a viewer that shows the sample site's home, and leaves it on some other page.

import type { Page } from "./browser";
import { knownFailure } from "./known";
import { click, h1Is, inFrame, onWebRtc, shellPath } from "./viewer";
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
    inFrame<boolean>(page, `[...doc.querySelectorAll('.grid img')].filter((img) => img.complete && img.naturalWidth === 800).length === 6`),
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

  if (!knownFailure(["safari", "safari-tp"], "Back returns to the gallery", "Back after a reload, older than this PR", log)) {
    log("Back returns to the gallery");
    await page.evaluate("history.back()");
    await h1Is(page, "Gallery");
    const back = await until("the address bar follows Back", async () => {
      const path = await shellPath(page);
      return path.endsWith("/gallery/") && path;
    });
    assertEqual(back, `${root}gallery/`, "Back returns to the gallery, and the address bar follows");
  }

  log("a deep link opens on its page in a new tab");
  const shared = await open(`${origin}${root}gallery/mandelbrot.html`);
  await shared.front();
  await h1Is(shared, "Mandelbrot");
  await onWebRtc(shared);
  assertEqual(await shellPath(shared), `${root}gallery/mandelbrot.html`, "a deep link opens on its page");
  await shared.close();
  await page.front();
}

export async function checkListing(page: Page, log: Log) {
  const root = await shellPath(page);
  await click(page, 'a[href="files/"]');
  await h1Is(page, "Index of /files/");
  const names = await inFrame<string[]>(page, `[...doc.querySelectorAll('td a')].map((a) => a.textContent)`);
  log(`files/ lists: ${names.join(", ")}`);
  assertEqual(
    names,
    ["Parent Directory", "docs/", "empty/", "café.txt", "data.json", "name with spaces.txt", "photo.jpg", "readme.txt", "table.csv"],
    "the listing shows folders first, then files, without hidden names",
  );
  await click(page, 'a[href="docs/"]');
  await h1Is(page, "Index of /files/docs/");
  await click(page, 'a[href="deep/"]');
  await h1Is(page, "Index of /files/docs/deep/");
  await click(page, 'a[href="../"]');
  await h1Is(page, "Index of /files/docs/");
  assertEqual(await shellPath(page), `${root}files/docs/`, "Parent Directory goes 1 folder up");
  await click(page, 'a[href="guide.md"]');
  const guide = await until("the file opens from the listing", () =>
    inFrame<string | null>(page, `doc.body?.innerText.includes('# Guide') ? doc.body.innerText : null`),
  );
  assert(guide.startsWith("# Guide"), "a file opens from the listing");
  assertEqual(await shellPath(page), `${root}files/docs/guide.md`, "the address bar follows into the listing");
}

/**
 * The status bar on a narrow screen: at each width it must not overflow, and it drops its parts
 * in a fixed order: the rate, then the path detail. The dot and the state word always stay. The
 * bar never shows the hash.
 *
 * Each width is on one side of a breakpoint in `web/shell.css`, and the bar holds its longest
 * texts, so the check fails if a breakpoint is too low.
 */
export async function checkBarLayout(page: Page, label: string, log: Log) {
  const longest = { state: "disconnected", detail: "WebRTC direct · 999 ms", rate: "999 KB/s" };
  const expected: [width: number, visible: string[]][] = [
    [1024, ["state", "detail", "rate"]],
    [440, ["state", "detail", "rate"]],
    [439, ["state", "detail"]],
    [340, ["state", "detail"]],
    [339, ["state"]],
    [320, ["state"]],
  ];
  for (const [width, visible] of expected) {
    await page.viewport(width);
    const seen = await page.evaluate<{ overflow: boolean; visible: string[] }>(`(() => {
      const bar = document.querySelector('#bar')
      const longest = ${JSON.stringify(longest)}
      bar.querySelector('.state-text').textContent = longest.state
      for (const part of ['detail', 'rate']) bar.querySelector('.' + part).textContent = longest[part]
      const shown = (selector) => {
        const part = bar.querySelector(selector)
        return part !== null && getComputedStyle(part).display !== 'none'
      }
      return {
        overflow: bar.scrollWidth > bar.clientWidth,
        visible: ['state', 'hash', 'detail', 'rate'].filter((part) => shown('.' + part)),
      }
    })()`);
    log(`${label} bar at ${width} px: ${seen.visible.join(", ")}${seen.overflow ? ", OVERFLOW" : ""}`);
    assert(!seen.overflow, `the ${label} bar fits at ${width} px`);
    assertEqual(seen.visible, visible, `the ${label} bar at ${width} px shows ${visible.join(", ")}`);
  }
  await page.viewport(null);
}
