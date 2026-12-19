# visage-dom, vendored

The view runtime of [visage](https://github.com/agent-habilis/visage): generator
components, signals, JSX. No dependencies, consumed as TypeScript source
(`web/tsconfig.json` maps `visage-dom` here), with no install and no build.

Copied from `packages/visage-dom/src` at visage `0f23fa2` on 2026-12-19 (branch
`feat/visage-dom`, agent-habilis/visage#2, which adds `visage-dom/hydrate`),
without its tests (they need a DOM test setup, and `web/`'s `bun test` would run
them). No local patches: re-vendor with a plain copy, from `main` once #2 lands.

The code here avoids `using` and the runtime's resources (`interval`,
`listen`, …): they need `DisposableStack`, which Safari has from 27.3 only.
Cleanup goes through `ctx.aborted` and `try`/`finally` instead.
