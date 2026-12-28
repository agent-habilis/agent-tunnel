---
default: patch
---

# A new connection leaves an unchanged page alone

A browser in the background can lose its connection to the share. When it came back, the viewer always loaded the page again: it blinked, and in Safari its scroll moved. Now the viewer compares the files of the page with what the share has now, and shows the page again only if one of them changed.
