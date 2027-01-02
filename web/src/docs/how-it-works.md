---
title: How it works
description: What is in a link, the way of a request from the browser to your machine, the encryption, and what the relay does.
---

# How it works

The side that shares is the provider: the `agent-tunnel` program, or a browser
tab. The side that opens the link is the viewer.

## The link

```text
https://agent-tunnel.net/share/<hash>/<path>
```

- `<hash>` is the ticket of the provider: its id on the network, the address of a
  relay, and a checksum.
- `<path>` is the page in the shared site.

## The way of a request

<!-- steps -->

### The browser loads the web app

The web server sends the app: its pages, scripts and styles. It takes no part in
the share, and never sees a byte of the shared site.

### The 2 sides find each other

The viewer reads the ticket in the link, and reaches the provider through the
relay. The 2 sides exchange what they need for a direct WebRTC connection.

### The tunnel opens

The bytes then go directly between the 2 machines, inside a WebRTC data channel.

### The shared page asks for a file

The shared site runs in a frame. A service worker catches each request of that
frame, and sends it through the tunnel. The provider answers from the folder, or
from the local server.

<!-- /steps -->

A [pipe](/docs/pipe) has no browser, so it uses no WebRTC and no web app. It goes
over a direct path between the 2 programs, or over the relay.

## Encryption

Every tunnel runs over QUIC with TLS 1.3, from one end to the other. This is also
true when a relay carries it: the relay passes on bytes that it can not read.

The link is the key to a share. Anyone who has it can open the share while it
runs. The ticket of a pipe works once.

## The relay

The relay has 2 jobs:

- It carries the first messages, with which the 2 sides find each other.
- It carries the tunnel when no direct path is possible.

`--relay <url>` takes a relay of your own.

agent-tunnel tells our relays which app connects: its name and version, such as
`agent-tunnel/<version>`, and nothing else. A relay on another domain does not get
this. To turn it off, set `DO_NOT_TRACK=1`. In a browser, turn on its "Do Not
Track" setting.
