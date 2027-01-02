## 0.1.10 (2027-01-02)

### Fixes

#### The web app shows its pages when its own server is shared

`agent-tunnel port` on the server of the web app gave a black page: the app
took the address of the shared site for one of its own, and found no page for
it. It now takes the root of the shared site as its own root.

## 0.1.9 (2027-01-02)

### Fixes

- A link to a file that the browser saves, such as a .zip, shows its folder behind the save, not a black page
- An agent can share 1 file, and links straight to it when the viewer can show it

## 0.1.8 (2026-12-31)

### Fixes

- A viewer that connects again no longer keeps what its old connection held

## 0.1.7 (2026-12-30)

### Fixes

#### The first answer comes at once without WebRTC

A browser with no WebRTC path, for example one that reaches the share through a relay, waited up to 3 s for its first answer. The provider now answers at once.

## 0.1.6 (2026-12-29)

### Features

#### Mermaid diagrams and maths in Markdown files

A `mermaid` block in a rendered Markdown file is now drawn as a diagram. It zooms with its buttons, with 2 fingers or with a trackpad pinch. A block that cannot be drawn shows its source and the error.

Maths shows typeset, in the forms GitHub reads: `$x$`, `$$x$$`, ``$`x`$`` and ` ```math ` blocks. A price such as $5 stays text.

## 0.1.5 (2026-12-29)

### Features

#### Markdown files show rendered

A shared `.md` or `.markdown` file now shows as GitHub shows one in a repository: tables, task lists, footnotes, alerts, collapsed sections, heading links, emoji, front matter, code with colours and a copy button, and the HTML that GitHub allows. A switch in the page shows the source instead. A rendered file runs no script of its own. It can show images from other hosts, and such a host sees the reader's IP address, but not the share's link. Mermaid diagrams and maths show as source for now.

### Fixes

#### Home page works in Safari before 27.3

The home page showed a blank screen there: the router needs `DisposableStack`,
which those versions do not have. The page's script now installs one.

## 0.1.4 (2026-12-28)

### Fixes

#### A new connection leaves an unchanged page alone

A browser in the background can lose its connection to the share. When it came back, the viewer always loaded the page again: it blinked, and in Safari its scroll moved. Now the viewer compares the files of the page with what the share has now, and shows the page again only if one of them changed.

## 0.1.3 (2026-12-25)

### Fixes

#### Use only our relays in New York, Amsterdam and San Francisco

The default relays are now nyc-relay1, ams-relay1 and sfo-relay1 under agent-habilis.com. agent-tunnel uses no other relay by default. `--relay` still takes any relay.

#### Send the client version to our relays as the relay auth token

agent-tunnel sends `agent-tunnel/<version> habilis-network/<version>` to our relays under agent-habilis.com as the auth token of the connection, in place of the `User-Agent` header, and to no other relay. The browser client sends it too. `DO_NOT_TRACK=1`, or the "Do Not Track" setting of a browser, stops it.

## 0.1.2 (2026-12-23)

### Features

#### The hash of a link is base64url

A link from an older version does not open: update, and share again.

#### `agent-tunnel man` prints the manual

Every command and flag, the exit statuses, and recipes for agents, from the
binary itself.

#### `agent-tunnel pipe`: a direct pipe between 2 machines

`pipe send` and `pipe recv` move the output of a command to another machine.
`pipe open` and `pipe join` connect 2 commands in both directions, for agents
to chat too.

## 0.1.1 (2026-12-22)

### Features

- Share files, 1 or many, as a list; a listed file opens in a tab of its own

### Fixes

- A rate is 3 whole digits, and the listing's Download button keeps its width under a pointer
