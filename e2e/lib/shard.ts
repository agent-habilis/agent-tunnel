// Splits the scenarios of a run into shards, so that CI runs each shard on a runner of its own.

export type Shard = { index: number; count: number };

/**
 * Seconds of each scenario of 5 s or more, the median of 5 CI runs. They only balance the shards:
 * each other scenario, a new one too, counts `DEFAULT_SECONDS` and runs.
 */
export const SECONDS: Record<string, number> = {
  "folder-markdown-stable": 77,
  "viewer-relay-out": 51,
  "folder-markdown-maths": 42,
  "folder-markdown-tab": 40,
  "pipe-send": 36,
  "viewer-reconnect-keeps-page": 31,
  "viewer-reconnect": 20,
  "browser-provider-gone": 19,
  "port-markdown-answers": 19,
  "viewer-reconnect-closes-old": 19,
  "folder-markdown-hostile": 18,
  "folder-markdown-ring": 18,
  "browser-sample-site": 14,
  "folder-markdown-diagrams": 14,
  "folder-tabs": 12,
  "folder-markdown-look": 11,
  "folder-renders": 11,
  "folder-slash-redirect": 10,
  "port-markdown": 9,
  "folder-markdown-back": 7,
  "folder-markdown-safety": 7,
  "folder-markdown": 6,
  "viewer-late-tunnel": 6,
};
const DEFAULT_SECONDS = 4;
/** The flags of `run.ts` that take no value. */
const FLAGS = ["--no-build", "--keep", "--verbose"];

/**
 * `--shard i/n`, or `--shard=i/n`, out of the arguments of a run, and the other arguments. A flag
 * that is not known is an error: a run that ignores a misspelt `--shard` runs every scenario, and
 * passes.
 */
export function takeShard(argv: string[]): { shard: Shard | null; rest: string[] } {
  let shard: Shard | null = null;
  const rest: string[] = [];
  for (let at = 0; at < argv.length; at++) {
    const arg = argv[at]!;
    if (arg !== "--shard" && !arg.startsWith("--shard=")) {
      if (arg.startsWith("-") && !FLAGS.includes(arg)) {
        throw new Error(`${arg} is not a flag: give ${FLAGS.join(", ")} or --shard i/n`);
      }
      rest.push(arg);
      continue;
    }
    if (shard) throw new Error("give --shard 1 time");
    shard = parseShard(arg === "--shard" ? (argv[++at] ?? "") : arg.slice("--shard=".length));
  }
  return { shard, rest };
}

/** `2/3`: the second of 3 shards. */
export function parseShard(text: string): Shard {
  const [, index, count] = (/^(\d+)\/(\d+)$/.exec(text) ?? []).map(Number);
  if (!index || !count || index > count) throw new Error(`"${text}" is not a shard: give i/n, with 1 <= i <= n`);
  return { index, count };
}

/**
 * The scenarios of 1 shard, in the order of `all`. The longest scenario goes to the shard with the
 * least seconds, then the next, so each shard of 1 list agrees on the split.
 */
export function shardOf<T extends { name: string }>(all: T[], { index, count }: Shard): T[] {
  const seconds = (scenario: T) => (Object.hasOwn(SECONDS, scenario.name) ? SECONDS[scenario.name]! : DEFAULT_SECONDS);
  const loads = Array.from({ length: count }, () => 0);
  const mine = new Set<T>();
  for (const scenario of [...all].sort((a, b) => seconds(b) - seconds(a) || a.name.localeCompare(b.name))) {
    const least = loads.indexOf(Math.min(...loads));
    loads[least]! += seconds(scenario);
    if (least === index - 1) mine.add(scenario);
  }
  if (!mine.size) throw new Error(`shard ${index}/${count} has no scenario`);
  return all.filter((scenario) => mine.has(scenario));
}
