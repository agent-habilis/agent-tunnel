// What a scenario needs from a browser. Chrome (lib/chrome.ts) and Safari (lib/safari.ts) each
// fill it in. A scenario that needs more than this, such as a raw DevTools command, asks for a
// Chrome and names why in `chromeOnly`.

export type BrowserKind = "chrome" | "safari" | "safari-tp";

/** Which browser the suite tests: `E2E_BROWSER`, `chrome` by default. */
export function browserKind(): BrowserKind {
  const kind = process.env.E2E_BROWSER ?? "chrome";
  if (kind !== "chrome" && kind !== "safari" && kind !== "safari-tp") {
    throw new Error(`E2E_BROWSER is ${kind}; use chrome, safari or safari-tp`);
  }
  return kind;
}

export type BrowserOptions = {
  runId: string;
  /** The console log goes in `<dir>/console.log`, and Chrome's profile in `<dir>/profile`. */
  dir: string;
  verbose?: boolean;
  record: (message: string) => void;
};

/** 1 tab or window. */
export interface Page {
  /** Evaluate `expression` in the page, await a promise it returns, and return its value. */
  evaluate<T>(expression: string): Promise<T>;
  /** Go to `url` without a promise to wait for its load. */
  goto(url: string): Promise<unknown>;
  /** Go to `url` and wait for its load. */
  navigate(url: string): Promise<unknown>;
  reload(): Promise<unknown>;
  /** Bring the page to the front: a background page does not play media. */
  front(): Promise<unknown>;
  /** Close the tab, not only this connection to it. */
  close(): Promise<void>;
  /** Click the first element that matches `selector`. Chrome gives the click a user gesture; Safari cannot. */
  click(selector: string): Promise<void>;
  /**
   * A real click on `selector` in the frame `#site`, at its place on the screen: a user gesture, which
   * a click from a script is not, so the page may open a tab with it.
   */
  tap(selector: string): Promise<void>;
  /** A viewport `width` px wide, or the real one for `null`. */
  viewport(width: number | null): Promise<void>;
  /**
   * The tab dies and sends nothing. Chrome crashes it, and the connections go silent. Safari has
   * no crash command, so it closes the window.
   */
  crash(): Promise<void>;
}

export interface Browser {
  readonly kind: BrowserKind;
  readonly name: string;
  /** The first tab. */
  page(): Promise<Page>;
  /** A new tab on `url`. */
  newPage(url?: string): Promise<Page>;
  /**
   * The tab whose URL ends with `suffix`, once there is one: a tab that a page opened by itself, such
   * as a plain text file, which the viewer opens in a tab of its own.
   */
  openedPage(suffix: string): Promise<Page>;
  close(): Promise<void>;
}
