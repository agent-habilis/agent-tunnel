import type { Scenario } from "../lib/scenario";
import { sampleFolder } from "../lib/setup";
import { click, framePath, inFrame } from "../lib/viewer";
import { assert, until } from "../lib/wait";

/** What the frame shows of the web app: its title, and how many section links its bar has. */
const SEEN = `({
  title: doc.querySelector('h1')?.textContent ?? '',
  sections: [...doc.querySelectorAll('.sitebar a')].filter((link) => link.getAttribute('href')?.startsWith('#')).length,
})`;
type Seen = { title: string; sections: number };

export default {
  name: "port-own-site",
  checks: "the web app itself, shared as a port, shows its landing page, and shares a folder from there",
  async run(ctx) {
    const provider = await ctx.provider("provider", ["port", new URL(ctx.webUrl).port]);
    const tab = await (await ctx.chrome("viewer")).page();
    await tab.goto(provider.link);
    const landing = (when: string) =>
      until(
        `the frame shows the landing page ${when}`,
        async () => {
          const seen = await inFrame<Seen | null>(tab, `doc.readyState === 'complete' ? ${SEEN} : null`);
          return seen?.title === "agent-tunnel" && seen.sections > 0;
        },
        20_000,
      );
    await landing("with the section links");
    // The script runs after the load, and it is what emptied the page.
    await Bun.sleep(1000);
    await landing("once its script ran");

    ctx.log("share a folder from the page in the frame");
    await inFrame(tab, `win.eval(${JSON.stringify(sampleFolder())})`);
    await click(tab, "#share-folder");
    const link = await until("the dashboard shows a link", () =>
      inFrame<string>(tab, `doc.querySelector('#serving') && doc.querySelector('#link')?.value`),
    );
    assert(link.startsWith(`${ctx.webUrl}/share/`), `a link of the web app (got ${link})`);
    assert((await framePath(tab)).endsWith("/dashboard"), "the dashboard has its address below the frame");

    ctx.log("back to the landing page, with the share still on");
    await click(tab, ".sitebar-name");
    await landing("after the dashboard");
    assert((await framePath(tab)).startsWith("/share/_site/"), "the landing page stays in the frame");
  },
} satisfies Scenario;
