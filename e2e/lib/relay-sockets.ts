// The relay connections of a tab. Each endpoint that a viewer keeps bound has 1 WebSocket to
// its relay, so the open ones count the endpoints that the tab did not close.

import type { Page } from "./chrome";

/**
 * Record every WebSocket the page opens. Before the page loads.
 *
 * The page also gets no finalizer: a garbage collection would close an endpoint that the viewer
 * forgot, at a time nothing decides, and hide that it did not close it.
 */
export function recordSockets(page: Page) {
  return page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `window.FinalizationRegistry = undefined
      window.__sockets = []
      window.WebSocket = class extends WebSocket {
        constructor(...args) {
          super(...args)
          window.__sockets.push(this)
        }
      }`,
  });
}

/** How many relay connections the tab made, and how many are open now. */
export function relaySockets(page: Page): Promise<{ made: number; open: number }> {
  return page.evaluate(`(() => {
    const relays = window.__sockets.filter((socket) => new URL(socket.url).pathname === '/relay')
    return { made: relays.length, open: relays.filter((socket) => socket.readyState === WebSocket.OPEN).length }
  })()`);
}
