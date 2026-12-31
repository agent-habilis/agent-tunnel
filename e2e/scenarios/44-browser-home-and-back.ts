import type { Scenario } from "../lib/scenario";
import { sampleFolder, shareFromApp } from "../lib/setup";
import { barSays, sampleRenders } from "../lib/viewer";
import { assert, until } from "../lib/wait";

export default {
  name: "browser-home-and-back",
  checks:
    "a share runs on while its tab shows the landing page; Get started leads back; a link of an old binary and Join open it",
  async run(ctx) {
    const [providerChrome, viewerChrome] = await Promise.all([ctx.chrome("provider"), ctx.chrome("viewer")]);
    const provider = await providerChrome.page();
    const link = await shareFromApp(ctx, provider, "#share-folder", sampleFolder());
    const hash = new URL(link).pathname.split("/")[2]!;
    // A load of the tab would take this away.
    await provider.evaluate("window.__sameDocument = true");
    const at = (what: string, seen: string) =>
      until(what, () => provider.evaluate<boolean>(`window.__sameDocument === true && ${seen}`));
    const click = (selector: string) => provider.evaluate(`document.querySelector('${selector}').click()`);

    await click('.sitebar a[href="/"].pill');
    await at("the tab shows the landing page", "location.pathname === '/' && !!document.querySelector('#get-started')");
    assert(!(await provider.evaluate<boolean>("!!document.querySelector('#pick')")), "the landing page starts no share");

    ctx.log("a viewer comes while the tab shows the landing page, with a link of an old binary");
    const viewer = await viewerChrome.page();
    await viewer.goto(`${ctx.webUrl}/app/${hash}/`);
    await sampleRenders(viewer);
    await barSays(viewer, "connected");
    assert((await viewer.evaluate<string>("location.pathname")) === `/share/${hash}/`, "the old link opens the share");

    await click("#get-started");
    await at(
      "Get started shows the dashboard of the same share",
      `document.querySelector('#link')?.value === ${JSON.stringify(link)}`,
    );
    await at("the dashboard counts the viewer", "document.querySelector('#st-viewers')?.textContent === '1'");
    await barSays(viewer, "connected");

    ctx.log("another tab joins by the link, in the field");
    const joiner = await viewerChrome.newPage(ctx.appUrl);
    const type = (text: string) =>
      joiner.evaluate(`(() => {
        const field = document.querySelector('#join-link')
        field.value = ${JSON.stringify(text)}
        field.form.requestSubmit()
      })()`);
    await until("a text that is no link gets an error", async () => {
      // Before the page's script runs, a submit loads the page again.
      if (await joiner.evaluate<boolean>("!!document.querySelector('#join-link')")) await type("hello").catch(() => {});
      return joiner.evaluate<boolean>("location.pathname === '/app' && !!document.querySelector('#join-error')?.textContent");
    });
    await type(`https://example.com/share/${hash}/docs/`);
    await until("the share opens on this site, at the page of the link", () =>
      joiner.evaluate<boolean>(`location.href === ${JSON.stringify(`${ctx.webUrl}/share/${hash}/docs/`)}`),
    );
    await barSays(joiner, "connected");
  },
} satisfies Scenario;
