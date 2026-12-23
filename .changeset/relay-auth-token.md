---
default: patch
---

# Send the client version to our relays as the relay auth token

agent-tunnel sends `agent-tunnel/<version> habilis-network/<version>` to our relays under agent-habilis.com as the auth token of the connection, in place of the `User-Agent` header, and to no other relay. The browser client sends it too. `DO_NOT_TRACK=1`, or the "Do Not Track" setting of a browser, stops it.
