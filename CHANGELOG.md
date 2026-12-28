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
