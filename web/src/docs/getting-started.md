---
title: Getting started
description: Install agent-tunnel, share a folder, and open the link on another device. Or share from a browser tab, with no install.
---

# Getting started

From nothing to a page that is open on another device.

## From a terminal

<!-- steps -->

### Install the binary

Cargo builds it from the source and puts it in `~/.cargo/bin`. You need Rust.

```sh
cargo install --git https://github.com/agent-habilis/agent-tunnel agent-tunnel
```

### Share a folder

Give the command a folder of static files. It prints a link, and runs until
ctrl-c.

```sh
agent-tunnel folder ./site
```

### Open the link

Open the link in any browser, on any machine. The address bar follows the pages
of the shared site, so a reload or a copied link opens the same page.

### Edit a file

Change a file in the folder and save it. The open pages reload.

### Stop the share

Press ctrl-c. The link stops working for everyone.

<!-- /steps -->

## From a browser tab

There is nothing to install.

<!-- steps -->

### Open the app

Open [the app](/app) of this site.

### Pick what to share

Press **Share folder** or **Share files**. The page becomes the dashboard of the
share, with its link and the browsers that are connected.

### Send the link

Open the link in another browser, or on another device.

<!-- /steps -->

> [!WARNING]
> Keep the tab open: it is the server of what it shares. You can move between
> Home, Docs and App in that tab, and the share stays on.

In Chrome and Edge, a shared folder is live: each request reads the file as it is
on the disk then. In other browsers it is a snapshot of the files at the time of
the pick.

**Share files** shares only the files that you picked, as a list. An HTML file's
links to files that you did not pick find nothing.

## Open a share that you got

Click the link. Or open [the app](/app) and put the link in the field under
**Join**.
