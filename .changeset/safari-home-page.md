---
default: patch
---

# Home page works in Safari before 27.3

The home page showed a blank screen there: the router needs `DisposableStack`,
which those versions do not have. The page's script now installs one.
