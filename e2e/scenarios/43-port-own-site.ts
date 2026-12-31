import type { Scenario } from "../lib/scenario";
import { sampleFolder } from "../lib/setup";
import { click, framePath, inFrame } from "../lib/viewer";
import { assert, until } from "../lib/wait";

/** What the frame shows of the web app: its title, and the page that its bar marks. */
const SEEN = `({
  title: doc.querySelector('h1')?.textContent ?? '',
  page: doc.querySelector('.sitebar a[aria-current="page"]')?.textContent ?? '',
})`;
type Seen = { title: string; page: string };

export default {
  name: "port-own-site",
  checks: "the web app itself, shared as a port, shows its landing page, its docs and its app, and shares a folder from there",
  async run(ctx) {
    const provider = await ctx.provider("provider", ["port", new URL(ctx.webUrl).port]);
    const tab = await (await ctx.chrome("viewer")).page();
    await tab.goto(provider.link);
    const shows = (title: string, page: string, when: string) =>
      until(
        `the frame shows ${title} ${when}`,
        async () => {
          const seen = await inFrame<Seen | null>(tab, `doc.readyState === 'complete' ? ${SEEN} : null`);
          return seen?.title === title && seen.page === page;
        },
        20_000,
      );
    await shows("agent-tunnel", "Home", "at first");
    // The script runs after the load, and it is what emptied the page.
    await Bun.sleep(1000);
    await shows("agent-tunnel", "Home", "once its script ran");

    ctx.log("the docs in the frame");
    // A load of the page would take this away, and end a share of its tab.
    await inFrame(tab, "(win.sameDocument = true)");
    await click(tab, '.sitebar a.pill[href$="/docs"]');
    await shows("What is agent-tunnel", "Docs", "after Docs");
    await click(tab, '.article a[href$="/docs/pipe"]');
    await shows("Pipe", "Pipe", "after a link in the text");
    assert((await framePath(tab)).endsWith("/docs/pipe"), "the page has its address below the frame");
    // Home in the menu of a phone.
    await click(tab, ".site-menu-panel a");
    await shows("agent-tunnel", "Home", "after the docs");
    assert(await inFrame<boolean>(tab, "win.sameDocument === true"), "no move loads the page");

    ctx.log("share a folder from the app in the frame");
    await click(tab, "#get-started");
    await shows("App", "App", "after Get started");
    assert((await framePath(tab)).endsWith("/app"), "the app has its address below the frame");
    await inFrame(tab, `win.eval(${JSON.stringify(sampleFolder())})`);
    await click(tab, "#share-folder");
    const link = await until("the dashboard shows a link", () =>
      inFrame<string>(tab, `doc.querySelector('#serving') && doc.querySelector('#link')?.value`),
    );
    assert(link.startsWith(`${ctx.webUrl}/share/`), `a link of the web app (got ${link})`);
    assert((await framePath(tab)).endsWith("/app"), "the dashboard stays at the address of the app");

    ctx.log("back to the landing page, with the share still on");
    await click(tab, ".sitebar-name");
    await shows("agent-tunnel", "Home", "after the dashboard");
    assert((await framePath(tab)).startsWith("/share/_site/"), "the landing page stays in the frame");
    await click(tab, "#get-started");
    await shows("Dashboard", "App", "while the share is on");
  },
} satisfies Scenario;
