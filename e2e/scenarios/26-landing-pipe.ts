import type { Scenario } from "../lib/scenario";
import { assert, until } from "../lib/wait";

export default {
  name: "landing-pipe",
  checks: "the landing page shows the pipe commands, each with a copy button, and fits a phone",
  async run(ctx) {
    const page = await (await ctx.chrome("viewer")).page();
    await page.navigate(ctx.homeUrl);
    const seen = await until("the pipe section", () =>
      page.evaluate<{ commands: string[]; buttons: number } | null>(`(() => {
        const card = document.querySelector('section[aria-labelledby="h-pipe"]')
        return card && {
          commands: [...card.querySelectorAll('.mono')].map((command) => command.textContent),
          buttons: card.querySelectorAll('button').length,
        }
      })()`),
    );
    assert(
      seen.commands.length === 3 && seen.commands.every((command) => command.startsWith("agent-tunnel pipe ")),
      `3 pipe commands (got ${seen.commands.join(" / ")})`,
    );
    assert(seen.buttons === 3, `a copy button each (got ${seen.buttons})`);
    await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    const over = await page.evaluate<number>("document.documentElement.scrollWidth - innerWidth");
    assert(over <= 0, `nothing is wider than a phone (over by ${over} px)`);
  },
} satisfies Scenario;
