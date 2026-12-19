# visage-dom, vendored

The view runtime of [visage](https://github.com/agent-habilis/visage): generator
components, signals, JSX. No dependencies, consumed as TypeScript source
(`web/tsconfig.json` maps `visage-dom` here), with no install and no build.

Copied from `packages/visage-dom/src` at visage `2bca4da` on 2026-12-19, without
its tests (they need a DOM test setup, and `web/`'s `bun test` would run them).
No local patches: re-vendor with a plain copy.

The code here avoids `using` and the runtime's resources (`interval`,
`listen`, …): they need `DisposableStack`, which Safari has from 27.3 only.
Cleanup goes through `ctx.aborted` and `try`/`finally` instead.
