import { PipeEnd } from "../lib/pipe";
import type { Context, Scenario } from "../lib/scenario";
import { assert } from "../lib/wait";

/** 1 transfer: `send` with these arguments and stdin, then `recv`. */
async function transfer(ctx: Context, name: string, args: string[], stdin: Uint8Array | "ignore" = "ignore") {
  const sender = new PipeEnd(ctx, `${name}-send`, ["send", ...args], stdin);
  const receiver = new PipeEnd(ctx, `${name}-recv`, ["recv", await sender.ticket()]);
  const [sent, got] = await Promise.all([sender.ended(), receiver.ended()]);
  return { sent, got };
}

async function bytes(ctx: Context) {
  const input = new Uint8Array(5_000_000).map((_, i) => (i * 31 + (i >> 8)) & 0xff);
  const { sent, got } = await transfer(ctx, "bytes", [], input);
  assert(sent.code === 0 && got.code === 0, `both ends succeed (got ${sent.code}, ${got.code}: ${sent.stderr}${got.stderr})`);
  assert(sent.stderr === "" && got.stderr === "", "stderr is empty on success");
  assert(Buffer.from(got.stdout).equals(Buffer.from(input)), "5 MB arrive byte for byte");
  ctx.log("5 MB arrive");
}

async function failure(ctx: Context) {
  const { sent, got } = await transfer(ctx, "failure", ["--", "sh", "-c", "echo part; exit 7"]);
  assert(sent.code === 1 && got.code === 1, `a command that fails fails both ends (got ${sent.code}, ${got.code})`);
  assert(got.stderr.includes("status 7"), `the receiver says why (got ${got.stderr})`);
  assert(new TextDecoder().decode(got.stdout) === "part\n", "what the command wrote arrives");
  ctx.log("the failure of a command reaches the receiver");
}

async function stopped(ctx: Context) {
  // It says when the bytes flow, so the signal comes in the middle of the pipe.
  const sender = new PipeEnd(ctx, "stopped-send", ["send", "--", "sh", "-c", "echo started >&2; exec sleep 60"]);
  const receiver = new PipeEnd(ctx, "stopped-recv", ["recv", await sender.ticket()]);
  await Bun.sleep(4_000);
  sender.kill("SIGTERM");
  const [sent, got] = await Promise.all([sender.ended(), receiver.ended()]);
  assert(sent.stderr === "started\n", `the receiver was there before the signal (got ${sent.stderr})`);
  assert(sent.code === 143, `a signal is in the exit status (got ${sent.code})`);
  assert(got.code === 3, `the receiver learns that the sender was stopped (got ${got.code}: ${got.stderr})`);
  ctx.log("a stopped sender is not an end of file");
}

async function killed(ctx: Context) {
  const sender = new PipeEnd(ctx, "killed-send", ["send"], "pipe");
  const receiver = new PipeEnd(ctx, "killed-recv", ["recv", await sender.ticket()]);
  await Bun.sleep(4_000);
  sender.kill("SIGKILL");
  const [, got] = await Promise.all([sender.ended(), receiver.ended()]);
  assert(got.code === 1, `a sender that dies is an error, not an end of file (got ${got.code})`);
  assert(got.stderr.includes("connection was lost"), `and the receiver was connected (got ${got.stderr})`);
  ctx.log("a killed sender is an error");
}

export default {
  name: "pipe-send",
  checks: "pipe send and recv: every byte, the exit status of each end, and a sender that fails, stops or dies",
  timeoutMs: 90_000,
  async run(ctx) {
    await Promise.all([bytes(ctx), failure(ctx), stopped(ctx), killed(ctx)]);
  },
} satisfies Scenario;
