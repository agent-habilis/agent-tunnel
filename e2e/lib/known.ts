// A step that a browser fails on main too. The step is skipped on that browser, the line says why,
// and the run prints every skip at its end. Remove the call when the bug is fixed.

import { browserKind, type BrowserKind } from "./browser";

/** The skips of this run, for the summary. */
export const knownFailures: string[] = [];

/** True when `step` is a known failure on the browser under test: skip it. */
export function knownFailure(kinds: BrowserKind[], step: string, why: string, log: (message: string) => void): boolean {
  if (!kinds.includes(browserKind())) return false;
  const line = `SKIPPED STEP, known ${browserKind().replace(/-tp$/, "")} failure: ${why}: ${step}`;
  knownFailures.push(line);
  log(line);
  return true;
}
