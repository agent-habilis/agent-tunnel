---
default: patch
---

# The web app shows its pages when its own server is shared

`agent-tunnel port` on the server of the web app gave a black page: the app
took the address of the shared site for one of its own, and found no page for
it. It now takes the root of the shared site as its own root.
