import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";

import { parseShard, SECONDS, shardOf, takeShard } from "./shard";

const dir = join(import.meta.dir, "../scenarios");
const real: { name: string }[] = await Promise.all(
  readdirSync(dir)
    .filter((file) => file.endsWith(".ts"))
    .sort()
    .map(async (file) => (await import(join(dir, file))).default),
);
const all = [...real, { name: "a-new-scenario-with-no-weight" }];
const names = (scenarios: { name: string }[]) => scenarios.map((each) => each.name);

describe("shards", () => {
  test("3 shards together give each scenario 1 time, also a new one with no weight", () => {
    const given = [1, 2, 3].flatMap((index) => names(shardOf(all, { index, count: 3 })));
    expect(given.sort()).toEqual(names(all).sort());
  });

  test("a shard keeps the order of the run", () => {
    const shard = names(shardOf(all, { index: 1, count: 3 }));
    expect(shard).toEqual(names(all).filter((name) => shard.includes(name)));
  });

  test("each weight is the weight of a scenario", () => {
    expect(Object.keys(SECONDS).filter((name) => !names(all).includes(name))).toEqual([]);
  });

  test("the longest scenarios do not share a shard", () => {
    const longest = Object.entries(SECONDS)
      .toSorted(([, a], [, b]) => b - a)
      .slice(0, 3);
    const of = (name: string) => [1, 2, 3].find((index) => names(shardOf(all, { index, count: 3 })).includes(name));
    expect(new Set(longest.map(([name]) => of(name))).size).toBe(3);
  });

  test("an invalid shard is an error", () => {
    expect(parseShard("2/3")).toEqual({ index: 2, count: 3 });
    for (const text of ["", "0/3", "4/3", "1", "a/3", "1/0", "1/3/5", "-1/3", "1.5/3"]) {
      expect(() => parseShard(text)).toThrow("is not a shard");
    }
  });

  test("--shard takes both forms, and leaves the other arguments", () => {
    for (const argv of [
      ["all", "--shard", "2/3", "--keep"],
      ["all", "--shard=2/3", "--keep"],
    ]) {
      expect(takeShard(argv)).toEqual({ shard: { index: 2, count: 3 }, rest: ["all", "--keep"] });
    }
    expect(takeShard(["all"])).toEqual({ shard: null, rest: ["all"] });
  });

  test("a second or a misspelt shard flag is an error, not a run of everything", () => {
    expect(() => takeShard(["--shard", "1/3", "--shard", "2/3"])).toThrow("1 time");
    expect(() => takeShard(["--shard=1/3", "--shard=1/3"])).toThrow("1 time");
    for (const flag of ["--shards=1/3", "-shard", "--Shard"]) {
      expect(() => takeShard(["all", flag, "1/3"])).toThrow("is not a flag");
    }
    expect(() => takeShard(["--shard"])).toThrow("is not a shard");
    expect(() => takeShard(["--shard="])).toThrow("is not a shard");
  });

  test("any unknown flag is an error: a misspelt shard flag runs everything", () => {
    for (const flag of ["--shrad=2/3", "--shar=2/3", "--kep"]) {
      expect(() => takeShard(["all", flag])).toThrow("is not a flag");
    }
    expect(takeShard(["--no-build", "--keep", "--verbose"]).rest).toEqual(["--no-build", "--keep", "--verbose"]);
  });

  test("a scenario with the name of an object property has the default weight", () => {
    const odd = ["constructor", "toString", "a", "b"].map((name) => ({ name }));
    const given = [1, 2].flatMap((index) => names(shardOf(odd, { index, count: 2 })));
    expect(given.sort()).toEqual(names(odd).sort());
  });

  test("an empty shard is an error, not a green run", () => {
    expect(() => shardOf([{ name: "only" }], { index: 2, count: 3 })).toThrow("has no scenario");
  });
});
