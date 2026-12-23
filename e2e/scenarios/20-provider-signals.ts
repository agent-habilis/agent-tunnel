import type { Scenario } from "../lib/scenario";
import { SAMPLE_SITE } from "../lib/scenario";
import { barSays, onWebRtc, sampleRenders } from "../lib/viewer";
import { assertEqual, until } from "../lib/wait";

export default {
  name: "provider-signals",
  checks: "kill and a closed terminal (SIGHUP) end the provider as Ctrl-C does: the viewer sees it within 2 s",
  async run(ctx) {
    const chrome = await ctx.browser("viewer");
    for (const signal of ["TERM", "HUP"] as const) {
      const provider = await ctx.provider(`provider-${signal}`, ["folder", SAMPLE_SITE]);
      const tab = await chrome.newPage(provider.link);
      await sampleRenders(tab);
      await onWebRtc(tab);
      const started = Date.now();
      provider.proc.send(signal);
      await barSays(tab, "disconnected", 2_000);
      ctx.log(`SIG${signal}: the viewer saw "disconnected" in ${((Date.now() - started) / 1000).toFixed(1)} s`);
      await until(`the provider ends after SIG${signal}`, () => !provider.proc.running);
      assertEqual(provider.proc.exitCode, 0, `the exit code after 1 SIG${signal}`);
      await tab.close();
    }
  },
} satisfies Scenario;
