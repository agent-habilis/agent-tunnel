// Splits the scenarios of a run into shards, so that CI runs each shard on a runner of its own.

export type Shard = { index: number; count: number };

/**
 * Seconds of each long scenario, from a CI run. They only balance the shards: each other scenario,
 * a new one too, counts `DEFAULT_SECONDS` and runs.
 */
const SECONDS: Record<string, number> = {
  "folder-markdown-stable": 77,
  "folder-markdown-maths": 41,
  "folder-markdown-tab": 38,
  "pipe-send": 36,
  "viewer-reconnect-keeps-page": 31,
  "port-markdown-answers": 20,
  "viewer-reconnect": 20,
  "browser-provider-gone": 19,
  "folder-markdown-hostile": 18,
  "folder-markdown-ring": 18,
  "browser-sample-site": 15,
  "folder-markdown-diagrams": 14,
  "folder-tabs": 14,
  "folder-renders": 12,
  "folder-markdown-look": 11,
  "port-markdown": 10,
  "folder-markdown-back": 7,
  "folder-markdown-safety": 7,
  "folder-markdown": 6,
  "folder-bar-layout": 5,
  "folder-gallery": 5,
  "folder-no-watch": 5,
};
const DEFAULT_SECONDS = 4;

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
  const seconds = (scenario: T) => SECONDS[scenario.name] ?? DEFAULT_SECONDS;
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
