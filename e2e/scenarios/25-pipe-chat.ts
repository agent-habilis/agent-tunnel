import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { PipeEnd } from "../lib/pipe";
import type { Scenario } from "../lib/scenario";
import { assert, until } from "../lib/wait";

/** The command of the README, in a folder of its own. */
const chat = (dir: string) => ["--", "sh", "-c", `cd '${dir}'; tail -n +1 -f out.txt & cat > in.txt; kill $!`];

export default {
  name: "pipe-chat",
  checks: "2 agents chat over pipe open and join, each with a file per direction; both learn when it ends",
  async run(ctx) {
    const [alice, bob] = ["alice", "bob"].map((name) => ctx.folder(name, { "out.txt": "", "in.txt": "" })) as [string, string];
    const host = new PipeEnd(ctx, "open", ["open", ...chat(alice)]);
    const guest = new PipeEnd(ctx, "join", ["join", await host.ticket(), ...chat(bob)]);

    let [sent, answered] = ["", ""];
    for (const line of ["tests pass, want the build?\n", "it is 40 MB\n"]) {
      appendFileSync(join(alice, "out.txt"), line);
      sent += line;
      await until("bob reads it", () => readFileSync(join(bob, "in.txt"), "utf8") === sent);
      appendFileSync(join(bob, "out.txt"), "yes\n");
      answered += "yes\n";
      await until("alice reads the answer", () => readFileSync(join(alice, "in.txt"), "utf8") === answered);
    }
    ctx.log("4 messages, while both pipes stay open");

    guest.kill("SIGTERM");
    const [opened, joined] = await Promise.all([host.ended(), guest.ended()]);
    assert(joined.code === 143, `the agent that leaves (got ${joined.code})`);
    assert(opened.code === 3, `the other one learns that it left (got ${opened.code}: ${opened.stderr})`);
  },
} satisfies Scenario;
