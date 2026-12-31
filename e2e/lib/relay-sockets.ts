// What the tunnels of a viewer's tab hold, for a test that they let go of it. Each endpoint that a
// viewer keeps bound has 1 WebSocket to its relay, so the open ones count the endpoints that the
// tab did not close. Each tunnel over WebRTC has 1 peer connection.

import type { Page } from "./chrome";

/** Where a relay socket goes while the relay is out of reach. */
const NOWHERE = "ws://127.0.0.1:9/relay";

/**
 * Record every WebSocket and peer connection the page makes. Before the page loads. While the page
 * has `__relayOut` set, a relay socket goes to a port where nothing listens.
 *
 * The page also gets no finalizer: a garbage collection would close what the viewer forgot, at a
 * time nothing decides, and hide that it did not close it.
 */
export function recordResources(page: Page) {
  return page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `window.FinalizationRegistry = undefined
      window.__sockets = []
      window.__peers = []
      window.WebSocket = class extends WebSocket {
        constructor(url, ...rest) {
          const out = window.__relayOut && new URL(url).pathname === '/relay'
          super(out ? '${NOWHERE}' : url, ...rest)
          window.__sockets.push(this)
        }
      }
      window.RTCPeerConnection = class extends RTCPeerConnection {
        constructor(...args) {
          super(...args)
          window.__peers.push(this)
        }
      }`,
  });
}

export type Held = { made: number; open: number };

/**
 * The page hears no close of a data channel or a peer connection, so only a close by the viewer
 * itself ends a peer connection. Before the page loads.
 *
 * Without it, a provider that is up closes its side, and the browser then ends ours.
 */
export function ignoreRemoteCloses(page: Page) {
  return page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `for (const [type, names] of [
        [RTCDataChannel, ['onclose', 'onerror']],
        [RTCPeerConnection, ['onconnectionstatechange']],
      ]) {
        for (const name of names) Object.defineProperty(type.prototype, name, { set() {}, get: () => null })
      }`,
  });
}

/** How many connections to a relay in reach the tab made, and how many are open now. */
export function relaySockets(page: Page): Promise<Held> {
  return page.evaluate(`(() => {
    const relays = window.__sockets.filter((socket) => new URL(socket.url).pathname === '/relay' && socket.url !== '${NOWHERE}')
    return { made: relays.length, open: relays.filter((socket) => socket.readyState === WebSocket.OPEN).length }
  })()`);
}

/** How many peer connections the tab made, and how many it has not closed. */
export function peerConnections(page: Page): Promise<Held> {
  return page.evaluate(`({
    made: window.__peers.length,
    open: window.__peers.filter((peer) => peer.signalingState !== 'closed').length,
  })`);
}
