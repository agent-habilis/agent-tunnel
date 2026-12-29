import type { Page } from "../lib/chrome";
import type { Context, Scenario } from "../lib/scenario";
import { SAMPLE_SITE } from "../lib/scenario";
import { appendFileSync, cpSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { h1Is, inFrame, readBar, tap } from "../lib/viewer";
import { assert, assertEqual, until } from "../lib/wait";

const block = (source: string[]) => "```mermaid\n" + source.join("\n") + "\n```\n";
/** A flowchart of `n` steps in a column. */
function chain(n: number) {
  const step = (i: number) => `n${i}[Step number ${i}]`;
  return block(["flowchart TD", ...Array.from({ length: n }, (_, i) => `${step(i)} --> ${step(i + 1)}`)]);
}
/** Diagrams that would hold the thread for seconds or minutes, each past a limit. */
const HOSTILE = [
  block(["venn-beta", ...Array.from({ length: 150 }, (_, i) => `set A${i}`)]),
  block(["swimlane-beta LR", ...Array.from({ length: 200 }, (_, i) => `subgraph s${i}\nx${i}-->x0\nend`)]),
  block(["flowchart LR", ...Array.from({ length: 400 }, (_, i) => `a${i % 20}-->b${i % 21}`)]),
  block(["flowchart LR", "a".repeat(11_000)]),
  // More SVG than Mermaid may write.
  block(["gantt", "dateFormat YYYY-MM-DD", "todayMarker off", "tickInterval 1day", "a :2000-01-01, 9000d"]),
  chain(200),
].join("\n");

/** The shadow root of the file on screen: the layer over the page, or the file's own page. */
const ROOT = `(doc.getElementById('agent-tunnel-file') ?? doc.querySelector('agent-tunnel-md:not([data-layer])'))?.shadowRoot`;

type Seen = { images: number; blocks: number; broken: number; stray: number };

/** What is drawn, and what Mermaid left behind in any document of the tab. */
const seen = (page: Page) =>
  inFrame<Seen>(
    page,
    `((root) => ({
      images: [...(root?.querySelectorAll('.md-viewport > img') ?? [])].filter((image) => image.naturalWidth > 0).length,
      blocks: root?.querySelectorAll('code.language-mermaid').length ?? 0,
      broken: [...(root?.querySelectorAll('.md-note') ?? [])].filter((note) => note.textContent.startsWith('This diagram could not be drawn')).length,
      stray: [doc, window.parent.document].flatMap((d) => [...d.querySelectorAll('[id^="md-diagram"], [id^="dmd-diagram"], [id^="imd-diagram"]')]).length,
    }))(${ROOT})`,
  );

type Half = { left: number; right: number; width: number; background: string };

/** The zoom control of the first diagram, as it shows. */
const row = (page: Page) =>
  inFrame<{
    group: [string, string, number];
    capsule: { width: number; height: number; background: string };
    plus: Half;
    minus: Half;
    fromRight: number;
  }>(
    page,
    `((box) => {
      const group = box.querySelector('.md-stepper')
      const capsule = group.getBoundingClientRect()
      const half = (button) => {
        const rect = button.getBoundingClientRect()
        return { left: rect.left, right: rect.right, width: rect.width, background: win.getComputedStyle(button).backgroundColor }
      }
      const [plus, minus] = group.querySelectorAll('button')
      return {
        group: [group.getAttribute('role'), group.getAttribute('aria-label'), group.querySelectorAll('button').length],
        capsule: { width: capsule.width, height: capsule.height, background: win.getComputedStyle(group).backgroundColor },
        plus: half(plus),
        minus: half(minus),
        fromRight: Math.round(box.getBoundingClientRect().right - capsule.right),
      }
    })(${ROOT}.querySelector('.md-diagram'))`,
  );

type Corner = {
  right: number;
  bottom: number;
  box: number;
  inside: boolean;
  under: number;
  below: number;
};

/**
 * Where the zoom control of the first diagram is in its box: from its right and
 * bottom edges, and how far the drawing reaches under its top.
 */
const corner = (page: Page) =>
  inFrame<Corner>(
    page,
    `((box) => {
      const around = box.getBoundingClientRect()
      const capsule = box.querySelector('.md-stepper').getBoundingClientRect()
      const image = box.querySelector('img').getBoundingClientRect()
      const next = box.nextElementSibling.getBoundingClientRect()
      return {
        right: Math.round(around.right - capsule.right),
        bottom: Math.round(around.bottom - capsule.bottom),
        box: Math.round(around.height),
        inside: capsule.top >= around.top && capsule.left >= around.left,
        under: Math.round(Math.min(image.bottom, around.bottom) - capsule.top),
        below: Math.round(next.top - around.bottom),
      }
    })(${ROOT}.querySelector('.md-diagram'))`,
  );

/** In the box's corner over a strip kept free; zoomed, over the drawing; at the end of a scroll, clear of it. */
async function inItsCorner(page: Page) {
  const fitted = await corner(page);
  assertEqual([fitted.right, fitted.bottom, fitted.inside], [8, 8, true], "the control is in the corner of the box");
  assert(fitted.under <= -8, `fitted, it covers no part of the drawing (${fitted.under})`);
  assertEqual(fitted.below, 16, "and adds no row under the box");
  for (let i = 0; i < 3; i++) await press(page, 0);
  const zoomed = await corner(page);
  assertEqual([zoomed.right, zoomed.bottom, zoomed.box], [8, 8, fitted.box], "zoomed, the box and the control stay");
  assert(zoomed.under > 0, `the drawing passes under it (${zoomed.under})`);
  const scrollTo = (where: string) =>
    inFrame(page, `((viewport) => viewport.scrollTo(${where}))(${ROOT}.querySelector('.md-viewport'))`);
  await scrollTo("viewport.scrollWidth, viewport.scrollHeight");
  const end = await corner(page);
  assertEqual([end.right, end.bottom], [8, 8], "a scroll does not move it");
  assert(end.under <= 0, `and brings the drawing's corner clear of it (${end.under})`);
  for (let i = 0; i < 4; i++) await press(page, 1);
  assertEqual(await corner(page), fitted, "− ends at the same layout");
}

/** 30 small steps of a trackpad pinch, 1 for each frame, from the fitted size. */
async function slowPinch(page: Page) {
  const width = (await state(page)).width;
  await inFrame(
    page,
    `(async (viewport) => {
      const rect = viewport.getBoundingClientRect()
      for (let i = 0; i < 30; i++) {
        viewport.dispatchEvent(new win.WheelEvent('wheel', { ctrlKey: true, deltaY: -1, bubbles: true, cancelable: true, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }))
        await new Promise((resolve) => win.requestAnimationFrame(() => win.requestAnimationFrame(resolve)))
      }
    })(${ROOT}.querySelector('.md-viewport'))`,
  );
  const after = (await state(page)).width;
  assert(after > width * 1.25, `a slow pinch leaves the fitted size (${width} to ${after})`);
  await press(page, 1);
  assertEqual((await state(page)).width, width, "and − brings it back");
}

/** For each code box: whether it holds a drawing, and whether it has a Copy button. */
const boxes = (page: Page) =>
  inFrame<[boolean, boolean][]>(
    page,
    `[...${ROOT}.querySelectorAll('.md-code')].map((box) => [box.querySelector('img') !== null, box.querySelector('.md-copy') !== null])`,
  );

/** A drawing has no Copy; a block that shows as code has one. */
async function copiesAsCode(page: Page, asCode: number) {
  const all = await boxes(page);
  assertEqual(all.filter(([drawn, copy]) => drawn === copy).length, 0, "Copy is on code, not on a drawing");
  assertEqual(all.filter(([drawn]) => !drawn).length, asCode, "as many show as code");
}

/** Which of + and − of the first diagram are off. */
const off = (page: Page) =>
  inFrame<boolean[]>(
    page,
    `[...${ROOT}.querySelectorAll('.md-diagram')][0].querySelectorAll('.md-stepper > button').values().map((b) => b.getAttribute('aria-disabled') === 'true').toArray()`,
  );
const press = (page: Page, i: number) =>
  inFrame(page, `${ROOT}.querySelector('.md-diagram').querySelectorAll('.md-stepper > button')[${i}].click()`);

type State = { width: number; scrolled: number; left: number; page: number; x: number; y: number };

/** The first diagram and its place on the screen. */
const state = async (page: Page): Promise<State> => ({
  ...(await inFrame<Omit<State, "page">>(
    page,
    `((root) => {
      const viewport = root.querySelector('.md-viewport')
      const rect = viewport.getBoundingClientRect()
      const frame = win.frameElement.getBoundingClientRect()
      return { width: viewport.querySelector('img').getBoundingClientRect().width, scrolled: root.host.scrollTop, left: viewport.scrollLeft, x: frame.left + rect.left + rect.width / 2, y: frame.top + rect.top + rect.height / 2 }
    })(${ROOT})`,
  )),
  page: await page.evaluate<number>("visualViewport.scale"),
});

const touch = (page: Page, type: "touchStart" | "touchMove" | "touchEnd", points: [number, number][]) =>
  page.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });

/** 2 fingers around the middle, from `from` to `to` apart; the second lands after the first and leaves before it. */
async function pinch(page: Page, { x, y }: State, from: number, to: number) {
  await touch(page, "touchStart", [[x - from / 2, y]]);
  await touch(page, "touchStart", [
    [x - from / 2, y],
    [x + from / 2, y],
  ]);
  for (let step = 1; step <= 8; step++) {
    const apart = from + ((to - from) * step) / 8;
    await touch(page, "touchMove", [
      [x - apart / 2, y],
      [x + apart / 2, y],
    ]);
    await Bun.sleep(30);
  }
  await touch(page, "touchMove", [[x - to / 2, y]]);
  await touch(page, "touchEnd", []);
  await Bun.sleep(200);
}

type Step = { off: number; width: number; left: number; height: number };
type Walk = { up: Step[]; down: Step[]; edges: boolean[] };

/** + to the largest zoom and − back, on 1 diagram: where its drawing is after each press. */
const walk = (page: Page, at: string) =>
  inFrame<Walk>(
    page,
    `((root) => {
      const box = [...root.querySelectorAll('.md-diagram')][${at}]
      const viewport = box.querySelector('.md-viewport')
      const image = viewport.querySelector('img')
      const [plus, minus] = box.querySelectorAll('.md-stepper > button')
      viewport.scrollIntoView({ block: 'center' })
      const step = () => {
        const around = viewport.getBoundingClientRect()
        const rect = image.getBoundingClientRect()
        const off = rect.left + rect.width / 2 - (around.left + viewport.clientLeft + viewport.clientWidth / 2)
        return { off: Math.round(off * 10) / 10, width: Math.round(rect.width), left: viewport.scrollLeft, height: root.host.scrollHeight }
      }
      const press = (button) => {
        const taken = []
        while (button.getAttribute('aria-disabled') !== 'true' && taken.length < 20) {
          button.click()
          taken.push(step())
        }
        return taken
      }
      press(minus)
      const up = [step(), ...press(plus)]
      const middle = viewport.scrollLeft
      const around = viewport.getBoundingClientRect()
      viewport.scrollLeft = 0
      const start = image.getBoundingClientRect().left >= around.left - 1
      viewport.scrollLeft = viewport.scrollWidth
      const end = image.getBoundingClientRect().right <= around.right + 1
      viewport.scrollLeft = middle
      return { up, down: press(minus), edges: [start, end] }
    })(${ROOT})`,
  );

async function centred(ctx: Context, page: Page, what: string, at: string) {
  const { up, down, edges } = await walk(page, at);
  const steps = [...up, ...down];
  ctx.log(
    `${what}: off centre by ${steps.map((step) => step.off).join(" ")} px; widths ${steps.map((step) => step.width).join(" ")}`,
  );
  assert(up.length > 2, `${what}: it zooms in steps`);
  for (const step of steps)
    assert(Math.abs(step.off) <= 2, `${what}: it stays in the middle (off by ${step.off} px at ${step.width} px wide)`);
  assertEqual(edges, [true, true], `${what}: at the largest, a scroll reaches both edges`);
  assertEqual(down.at(-1)!, up[0]!, `${what}: − comes back to where it started`);
  assertEqual([...new Set(steps.map((step) => step.height))], [up[0]!.height], `${what}: the page keeps its height`);
}

/**
 * `body` run on the diagram that is the flattest at its fitted size, wide and short: `box`, its
 * `viewport` and `image`, `glider` and `copy` (what a press shows on its way), `plus`, `minus`,
 * `fit()` (the fitted size, with no glide left) and `rect(element)`.
 */
const onShort = <T>(page: Page, body: string) =>
  inFrame<T>(
    page,
    `((root) => {
      const flatness = (box) => { const r = box.querySelector('img').getBoundingClientRect(); return r.height / r.width }
      const box = [...root.querySelectorAll('.md-diagram')].sort((a, b) => flatness(a) - flatness(b))[0]
      const viewport = box.querySelector('.md-viewport')
      const image = viewport.querySelector('img')
      const glider = box.querySelector('.md-glide')
      const copy = glider.querySelector('img')
      const [plus, minus] = box.querySelectorAll('.md-stepper > button')
      const rect = (element) => { const r = element.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round) }
      const fit = () => {
        for (let i = 0; i < 20 && minus.getAttribute('aria-disabled') !== 'true'; i++) minus.click()
        viewport.dispatchEvent(new win.Event('keydown'))
      }
      ${body}
    })(${ROOT})`,
  );

/** Once no press is on its way. */
const arrived = (page: Page) => until("the glide ends", () => onShort<boolean>(page, "return glider.hidden"));

type Pressed = { glides: number; from: number[]; start: number[]; end: number[]; to: number[]; factor: number };

/** 1 press of + or −, its glide held at its 2 ends, then let run out. */
async function pressed(page: Page, button: "plus" | "minus"): Promise<Pressed> {
  const result = await onShort<Pressed>(
    page,
    `const from = rect(image)
    ${button}.click()
    const runs = copy.getAnimations()
    const [run] = runs
    if (!run) return { glides: 0 }
    run.pause()
    run.currentTime = 0
    const start = rect(copy)
    run.currentTime = run.effect.getTiming().duration - 0.001
    const end = rect(copy)
    run.play()
    const fitted = Math.min(viewport.clientWidth, Number(image.getAttribute('width')))
    return { glides: glider.hidden ? 0 : runs.length, from, start, end, to: rect(image), factor: image.getBoundingClientRect().width / fitted }`,
  );
  await arrived(page);
  return result;
}

/** A short drawing shows whole in its box; 1 taller than the box is in its middle. */
async function inView(page: Page, what: string) {
  const { above, below, height, box } = await onShort<{ above: number; below: number; height: number; box: number }>(
    page,
    `const top = viewport.getBoundingClientRect().top + viewport.clientTop
    const at = image.getBoundingClientRect()
    return { above: at.top - top, below: top + viewport.clientHeight - at.bottom, height: at.height, box: viewport.clientHeight }`,
  );
  if (height <= box) assert(above >= -1 && below >= -1, `${what}: the drawing is whole in its box (${above}, ${below})`);
  else assert(Math.abs(above - below) <= 2, `${what}: the drawing is in the middle of its box (${above}, ${below})`);
}

const near = (a: number[], b: number[]) => a.every((value, i) => Math.abs(value - b[i]!) <= 1);

async function glides(ctx: Context, page: Page) {
  ctx.log("a press of + or − glides to its size, and a short drawing stays in view");
  await onShort(page, "viewport.scrollIntoView({ block: 'center' }); fit()");
  // To the largest zoom and back.
  for (const [button, factors] of [
    ["plus", [1.5, 2.25, 3.375, 5.0625, 7.59375, 8]],
    ["minus", [5.333, 3.556, 2.37, 1.58, 1.053, 1]],
  ] as const) {
    for (const factor of factors) {
      const press = await pressed(page, button);
      const what = `${button} to ${factor}`;
      assertEqual(press.glides, 1, `${what}: it glides`);
      assert(near(press.start, press.from), `${what}: from what was on screen (${press.start} and ${press.from})`);
      assert(near(press.end, press.to), `${what}: to where the drawing is (${press.end} and ${press.to})`);
      assert(Math.abs(press.factor - factor) < 0.01, `${what}: at its size (${press.factor})`);
      await inView(page, what);
    }
  }

  ctx.log("fast presses end where slow ones do, and 1 during a glide starts from what is on screen");
  const place = "return [...rect(image), viewport.scrollLeft, viewport.scrollTop]";
  for (let i = 0; i < 3; i++) await pressed(page, "plus");
  const slow = await onShort<number[]>(page, place);
  await onShort(page, "fit(); plus.click(); plus.click(); plus.click()");
  await arrived(page);
  assertEqual(await onShort<number[]>(page, place), slow, "3 fast presses, as 3 slow ones");
  const [held, taken] = await onShort<[number[], number[]]>(
    page,
    `fit()
    plus.click()
    const [run] = copy.getAnimations()
    run.pause()
    run.currentTime = run.effect.getTiming().duration / 2
    const held = rect(copy)
    plus.click()
    const [next] = copy.getAnimations()
    next.pause()
    next.currentTime = 0
    const taken = rect(copy)
    next.play()
    return [held, taken]`,
  );
  assert(near(held, taken), `the 2nd press starts where the 1st was (${held} and ${taken})`);
  await arrived(page);

  ctx.log("the reader's input ends a glide; a scroll event of the press itself does not");
  // Safari's: after the press, a pixel off what was read back right after it.
  const kept = await onShort<boolean>(
    page,
    `fit()
    plus.click()
    viewport.scrollLeft += viewport.scrollLeft > 0 ? -1 : 1
    viewport.dispatchEvent(new win.Event('scroll'))
    return !glider.hidden`,
  );
  assert(kept, "a scroll event 1 px off does not end the glide");
  await arrived(page);
  for (const event of [
    "new win.WheelEvent('wheel', { bubbles: true })",
    "new win.PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })",
    "new win.Event('touchstart', { bubbles: true })",
    "new win.KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' })",
  ]) {
    // A touch event of no fingers, where the pinch looks for them.
    const ended = await onShort<[boolean, boolean]>(
      page,
      `fit()
      plus.click()
      const before = !glider.hidden
      const event = ${event}
      if (event.type === 'touchstart') Object.defineProperty(event, 'touches', { value: [] })
      viewport.dispatchEvent(event)
      return [before, glider.hidden]`,
    );
    assertEqual(ended, [true, true], `${event.split("'")[1]} ends the glide`);
  }

  ctx.log("with reduced motion, no glide");
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  const still = await onShort<{ hidden: boolean; runs: number; grew: boolean }>(
    page,
    `fit()
    const width = image.getBoundingClientRect().width
    plus.click()
    return { hidden: glider.hidden, runs: copy.getAnimations().length, grew: image.getBoundingClientRect().width > width * 1.4 }`,
  );
  assertEqual(still, { hidden: true, runs: 0, grew: true }, "at its size at once");
  await page.send("Emulation.setEmulatedMedia", { features: [] });
  await onShort(page, "fit()");

  await unfolded(page);
}

/** Each diagram: how far its drawing is off the middle of its box, and the height of the box. */
const middles = (page: Page) =>
  inFrame<{ off: number; height: number }[]>(
    page,
    `[...${ROOT}.querySelectorAll('.md-diagram')].filter((box) => box.offsetParent).map((box) => {
      const viewport = box.querySelector('.md-viewport')
      const around = viewport.getBoundingClientRect()
      const image = viewport.querySelector('img').getBoundingClientRect()
      return { off: Math.abs(image.left + image.width / 2 - (around.left + viewport.clientWidth / 2)), height: Math.round(around.height) }
    })`,
  );

/**
 * The first flat diagram's box narrowed by `by` px: the height it keeps before and after, and how
 * far what was in its middle has moved, as a share of the drawing's width.
 */
const narrowed = (page: Page, by: number) =>
  onShort<{ before: string; after: string; drift: number }>(
    page,
    `box.style.width = ''
    return new Promise((resolve) => {
      const frames = (then) => win.requestAnimationFrame(() => win.requestAnimationFrame(then))
      const share = () => {
        const at = image.getBoundingClientRect()
        return (viewport.getBoundingClientRect().left + viewport.clientWidth / 2 - at.left) / at.width
      }
      frames(() => {
        const before = viewport.style.height
        const held = share()
        box.style.width = (box.clientWidth - ${by}) + 'px'
        frames(() => resolve({ before, after: viewport.style.height, drift: Math.abs(share() - held) }))
      })
    })`,
  );

/** A wide bar on what scrolls the file, as Windows' at a browser zoom under 100%: it sets no new height. */
async function besideABar(page: Page) {
  await page.send("Emulation.setDeviceMetricsOverride", { width: 466, height: 678, deviceScaleFactor: 1, mobile: false });
  await inFrame(
    page,
    `((root) => {
      for (const [at, rule] of [[root, ':host'], [doc.head, 'html']]) {
        const style = doc.createElement('style')
        style.className = 'wide-bar'
        style.textContent = rule + '::-webkit-scrollbar { width: 22px }'
        at.append(style)
      }
    })(${ROOT})`,
  );
  await until("the file scrolls beside a 22 px bar", () =>
    inFrame<boolean>(
      page,
      `((host) => (host.hasAttribute('data-layer') ? host.offsetWidth - host.clientWidth : win.innerWidth - doc.documentElement.clientWidth) === 22)(${ROOT}.host)`,
    ),
  );
  await onShort(page, "if (minus.getAttribute('aria-disabled') === 'true') plus.click()");
  const bar = await narrowed(page, 22);
  assertEqual(bar.after, bar.before, "narrower by the bar, the zoomed box keeps its height");
  assert(bar.drift < 0.005, `and what was in its middle (off by ${bar.drift} of the drawing)`);
  await onShort(page, "box.style.width = ''");
  await inFrame(page, `[doc, ${ROOT}].forEach((at) => at.querySelectorAll('.wide-bar').forEach((style) => style.remove()))`);
}

/** A screen that unfolds, and folds again. */
async function unfolded(page: Page) {
  const size = async (width: number, height: number) => {
    await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true });
    await until(`the page is ${width} wide`, () =>
      inFrame<boolean>(
        page,
        `win.innerWidth === ${width} && new Promise((r) => win.requestAnimationFrame(() => win.requestAnimationFrame(() => r(true))))`,
      ),
    );
  };
  const fitted: number[][] = [];
  for (const [width, height] of [
    [951, 669],
    [466, 678],
  ] as const) {
    await size(width, height);
    fitted.push((await middles(page)).map((each) => each.height));
  }
  await inFrame(page, `${ROOT}.querySelectorAll('.md-diagram button.md-plus').forEach((plus) => plus.click())`);
  for (const [i, [width, height]] of (
    [
      [951, 669],
      [466, 678],
    ] as const
  ).entries()) {
    await size(width, height);
    await until(`at ${width}, each zoomed drawing is in the middle of a box of its fitted height`, async () =>
      (await middles(page)).every((each, at) => each.off <= 1.5 && Math.abs(each.height - fitted[i]![at]!) <= 1),
    );
  }
  // A place the reader moved to stays in the middle, there and back.
  const share = () =>
    onShort<number>(
      page,
      `const around = viewport.getBoundingClientRect()
      const at = image.getBoundingClientRect()
      return (around.left + viewport.clientWidth / 2 - at.left) / at.width`,
    );
  await onShort(page, "plus.click(); plus.click(); viewport.scrollLeft = viewport.scrollWidth * 0.55");
  await until("the move is noted", () =>
    onShort<boolean>(
      page,
      "return new Promise((r) => win.requestAnimationFrame(() => win.requestAnimationFrame(() => r(true))))",
    ),
  );
  const moved = await share();
  assert(Math.abs(moved - 0.5) > 0.02, `the reader is off the middle (${moved})`);
  await size(951, 669);
  await size(466, 678);
  await until("the place is in the middle again", async () => Math.abs((await share()) - moved) < 0.005);
  const fold = await narrowed(page, 60);
  assert(fold.after !== fold.before, `60 px narrower, the zoomed box takes a new height (${fold.before})`);
  await besideABar(page);
  await onShort(page, "box.style.width = ''");
  await inFrame(
    page,
    `${ROOT}.querySelectorAll('.md-diagram button.md-minus').forEach((minus) => { for (let i = 0; i < 8; i++) minus.click() })`,
  );
  await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 780, deviceScaleFactor: 2, mobile: true });
}

async function buttonsAndFingers(ctx: Context, page: Page) {
  ctx.log("the buttons say what they can do, and 2 fingers zoom the diagram");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 780, deviceScaleFactor: 2, mobile: true });
  await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 });
  // From the folder's own page: the file's own page is what the last step left.
  await inFrame(
    page,
    "void win.location.assign(new URL('/share/_site/' + location.pathname.split('/')[2] + '/' + win.location.pathname.split('/')[4] + '/', location.origin))",
  );
  await h1Is(page, "agent-tunnel fixture");
  await inFrame(
    page,
    `(() => { const a = doc.createElement('a'); a.href = 'markdown/mermaid.md'; doc.body.append(a); a.click() })()`,
  );
  await until("it draws", async () => (await seen(page)).images > 3, 40_000);
  assertEqual(await off(page), [false, true], "at the fitted size, only + is on");
  await press(page, 0);
  assertEqual(await off(page), [false, false], "zoomed in, both are on");
  for (let i = 0; i < 6; i++) await press(page, 0);
  assertEqual(await off(page), [true, false], "at the largest, + is off");
  const largest = await row(page);
  assertEqual(largest.plus.background, "rgba(0, 0, 0, 0)", "the half that is off dims its icon only");
  for (let i = 0; i < 7; i++) await press(page, 1);
  assertEqual(await off(page), [false, true], "fitted again");
  const fitted = await row(page);
  assertEqual(fitted.group, ["group", "Zoom", 2], "1 control of 2 buttons");
  assertEqual(fitted.capsule, largest.capsule, "the capsule stays as it is");
  assertEqual(
    [fitted.capsule.height, fitted.plus.width, fitted.minus.width],
    [32, 44, 44],
    "as tall as before, a finger's width",
  );
  assert(fitted.plus.right <= fitted.minus.left, "the 2 do not overlap");
  assertEqual(fitted.fromRight, 8, "in the corner");
  await inItsCorner(page);
  await slowPinch(page);
  const { data } = (await page.send("Page.captureScreenshot")) as { data: string };
  writeFileSync(join(ctx.folder("shot", {}), "phone.png"), Buffer.from(data, "base64"));

  const before = await state(page);
  await pinch(page, before, 60, 240);
  const after = await state(page);
  assert(after.width > before.width * 2.5, `2 fingers grow the diagram (${before.width} to ${after.width})`);
  assertEqual(after.page, 1, "and not the page");
  assert(after.left > 0, `around the point between them (scrolled ${after.left})`);
  assertEqual(await off(page), [false, false], "the buttons follow");
  await pinch(page, after, 240, 20);
  assertEqual(await off(page), [false, true], "2 fingers come back to the fitted size");
  // A zoom between 2 steps: − lands on the fitted size, not beside it.
  await pinch(page, await state(page), 100, 155);
  await press(page, 1);
  assertEqual(await off(page), [false, true], "− from a pinched zoom is the fitted size");
  assertEqual((await state(page)).width, before.width, "exactly");

  const still = await state(page);
  await touch(page, "touchStart", [[still.x, still.y]]);
  for (let step = 1; step <= 8; step++) {
    await touch(page, "touchMove", [[still.x, still.y - step * 30]]);
    await Bun.sleep(30);
  }
  await touch(page, "touchEnd", []);
  await until("1 finger scrolls the page", async () => (await state(page)).scrolled > still.scrolled + 50);
  // On a narrow drawing, 1 of the 2 lands beside it.
  const narrow = await inFrame<{ at: number; x: number; beside: number; y: number; width: number }>(
    page,
    `((root) => {
      const all = [...root.querySelectorAll('.md-viewport')]
      const at = all.findIndex((v) => v.clientWidth - v.querySelector('img').getBoundingClientRect().width > 60)
      if (at < 0) return { at }
      all[at].scrollIntoView({ block: 'center' })
      const image = all[at].querySelector('img').getBoundingClientRect()
      const frame = win.frameElement.getBoundingClientRect()
      return { at, x: frame.left + image.left + image.width / 2, beside: frame.left + image.right + 20, y: frame.top + image.top + image.height / 2, width: image.width }
    })(${ROOT})`,
  );
  assert(narrow.at >= 0, "a diagram is narrower than its box");
  const apart = narrow.beside - narrow.x;
  await touch(page, "touchStart", [[narrow.x, narrow.y]]);
  await touch(page, "touchStart", [
    [narrow.x, narrow.y],
    [narrow.beside, narrow.y],
  ]);
  for (let step = 1; step <= 8; step++) {
    await touch(page, "touchMove", [
      [narrow.x - step * 10, narrow.y],
      [narrow.x + apart + step * 10, narrow.y],
    ]);
    await Bun.sleep(30);
  }
  await touch(page, "touchEnd", []);
  await until("the diagram grows", () =>
    inFrame<boolean>(
      page,
      `${ROOT}.querySelectorAll('.md-viewport > img')[${narrow.at}].getBoundingClientRect().width > ${narrow.width * 1.3}`,
    ),
  );
  ctx.log("a drawing stays in the middle of its box as it grows and shrinks");
  await centred(ctx, page, "a narrow one", String(narrow.at));
  await centred(ctx, page, "a wide one", "0");
  await glides(ctx, page);

  await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await page.send("Emulation.clearDeviceMetricsOverride");
  await inFrame(page, "win.history.back()");
  await h1Is(page, "agent-tunnel fixture");
}

export default {
  name: "folder-markdown-diagrams",
  checks: "mermaid blocks draw as images, in place and on the file's own page; a broken one says so and leaves nothing",
  timeoutMs: 180_000,
  async run(ctx) {
    const dir = ctx.folder("site", {});
    cpSync(SAMPLE_SITE, dir, { recursive: true });
    writeFileSync(join(dir, "hostile.md"), HOSTILE);
    appendFileSync(join(dir, "markdown/mermaid.md"), "\n```js\nlet stop = 1;\n```\n");
    writeFileSync(join(dir, "long.md"), chain(150));
    const provider = await ctx.provider("provider", ["folder", dir]);
    const chrome = await ctx.chrome("viewer");
    const page = await chrome.page();
    await page.goto(provider.link);
    await h1Is(page, "agent-tunnel fixture");
    await inFrame(
      page,
      `(() => { const a = doc.createElement('a'); a.id = 'md'; a.href = 'markdown/mermaid.md'; a.textContent = 'md'; doc.body.prepend(a) })()`,
    );

    for (const where of ["in place", "on its own page"]) {
      ctx.log(where);
      if (where === "in place") await tap(page, "#md");
      else await inFrame(page, "void win.location.assign(new URL('markdown/mermaid.md', win.location.href))");
      // All but the broken one, and the one in the closed section.
      await until(
        `every diagram draws ${where}`,
        async () => {
          const { images, blocks, broken } = await seen(page);
          return blocks > 0 && broken === 1 && images === blocks - 2;
        },
        40_000,
      );
      const before = await seen(page);
      assertEqual(before.stray, 0, "nothing of Mermaid's is left in a document");
      // The broken one, the one not drawn yet, and a block of another language.
      await copiesAsCode(page, 3);
      await inFrame(page, `((root) => { root.querySelector('details').open = true })(${ROOT})`);
      await until("the closed one draws when it opens", async () => (await seen(page)).images === before.images + 1);
      await copiesAsCode(page, 2);
      const zoomed = await inFrame<boolean[]>(
        page,
        `((box) => {
          const [zoomIn, zoomOut] = box.querySelectorAll('.md-stepper > button')
          zoomIn.scrollIntoView({ block: 'center' })
          const image = box.querySelector('img')
          const width = image.getBoundingClientRect().width
          zoomIn.click()
          const grew = image.getBoundingClientRect().width > width * 1.4
          zoomOut.click()
          return [grew, Math.abs(image.getBoundingClientRect().width - width) < 1]
        })(${ROOT}.querySelector('.md-diagram'))`,
      );
      assertEqual(zoomed, [true, true], "a diagram zooms and fits again");
      if (where === "in place") {
        const url = await inFrame<string>(page, `${ROOT}.querySelector('.md-viewport > img').src`);
        await inFrame(page, "win.history.back()");
        await h1Is(page, "agent-tunnel fixture");
        // Another file from here: the one ahead in the history is dropped, and its images with it.
        await inFrame(
          page,
          `(() => { const a = doc.createElement('a'); a.href = 'markdown/code.md'; doc.body.append(a); a.click() })()`,
        );
        await until("the images of a dropped file are freed", () =>
          inFrame<boolean>(page, `win.fetch(${JSON.stringify(url)}).then(() => false, () => true)`),
        );
        await inFrame(page, "win.history.back()");
        await h1Is(page, "agent-tunnel fixture");
      }
    }

    await buttonsAndFingers(ctx, page);

    ctx.log("diagrams past the limits");
    await page.evaluate(
      `(() => { window.__gap = 0; let last = performance.now(); const tick = () => { const now = performance.now(); window.__gap = Math.max(window.__gap, now - last); last = now; requestAnimationFrame(tick) }; requestAnimationFrame(tick) })()`,
    );
    await inFrame(page, `(() => { const a = doc.createElement('a'); a.href = 'hostile.md'; doc.body.append(a); a.click() })()`);
    await until(
      "each says why it is not drawn",
      () => inFrame<boolean>(page, `${ROOT}?.querySelectorAll('.md-note').length === 6`),
      20_000,
    );
    assertEqual((await seen(page)).images, 0, "none of them is drawn");
    const gap = await page.evaluate<number>("Math.round(window.__gap)");
    assert(gap < 1000, `no frame is late by 1 s (worst ${gap})`);
    ctx.log(`worst frame gap: ${gap} ms`);
    assertEqual((await readBar(page))?.state, "connected", "the tunnel stays connected");

    ctx.log("a long flowchart that is still one to read");
    await inFrame(page, "win.history.back()");
    await h1Is(page, "agent-tunnel fixture");
    await inFrame(page, `(() => { const a = doc.createElement('a'); a.href = 'long.md'; doc.body.append(a); a.click() })()`);
    await until("150 steps draw", async () => (await seen(page)).images === 1, 40_000);

    ctx.log("a wide scrollbar beside a zoomed diagram, on the file's own page: its document scrolls it, not a layer");
    await inFrame(page, "void win.location.assign(new URL('markdown/mermaid.md', win.location.href))");
    await until(
      "it draws on its own page",
      () =>
        inFrame<boolean>(
          page,
          `!doc.getElementById('agent-tunnel-file') && ${ROOT}?.querySelectorAll('.md-viewport > img').length > 3`,
        ),
      40_000,
    );
    await besideABar(page);
  },
} satisfies Scenario;
