/**
 * The Home page, the landing page at `/`: the hero, which leads to the
 * app, the install steps, the features and the footer. It starts no share, and
 * a share of this tab runs on while it shows.
 */
import { component } from 'visage-dom'
import { Routing } from 'visage-router'

import { SiteBar } from '../../components/site-bar/index.tsx'
import { CopyButton } from '../../components/copy-button/index.tsx'
import { tunnelLarge } from '../../components/tunnels/index.ts'
import { app } from '../../routes.tsx'
import { screenLink } from '../../screen.ts'

const STEPS = [
  { label: 'Install the binary', command: 'cargo install --git https://github.com/agent-habilis/agent-tunnel agent-tunnel' },
  { label: 'Share a folder of static files', command: 'agent-tunnel folder ./site' },
  { label: 'Or share a local HTTP server', command: 'agent-tunnel port 3000' },
]

const PIPE_STEPS = [
  { label: 'Send the output of a command', command: 'agent-tunnel pipe send -- tar cz ./dataset' },
  { label: 'Receive it on another machine', command: 'agent-tunnel pipe recv <ticket> | tar xz' },
  { label: 'Or connect a command in both directions', command: 'agent-tunnel pipe open -- some-stdio-server' },
]

/** 8 cards in rows of 4, then 2 `wide` ones that fill a row of their own. */
const FEATURES = [
  {
    icon: 'network',
    title: 'Peer to peer',
    text: 'The bytes go from the provider to the viewer. The web server sends only the app.',
  },
  { icon: 'lock', title: 'Encrypted', text: 'Every tunnel runs over QUIC with TLS 1.3, peer to peer.' },
  {
    icon: 'globe',
    title: 'No install to view',
    text: 'A viewer needs only a browser. The address bar follows the pages of the shared site.',
  },
  { icon: 'folders', title: 'Folder or port', text: 'Share a folder of static files, or put a local HTTP server behind a link.' },
  { icon: 'devices', title: 'Terminal or tab', text: ['The provider is the ', 'agent-tunnel', ' binary, or this browser tab.'] },
  {
    icon: 'reload',
    title: 'Live reload',
    text: 'An edit on disk reloads the open pages, from the binary or a live folder in this tab. A CSS edit swaps the styles in place.',
  },
  {
    icon: 'film',
    title: 'Media',
    text: 'Byte ranges get a 206, so audio and video seek. A folder with no index gets a file listing.',
  },
  {
    icon: 'earth',
    title: 'Multi-machine',
    text: 'Same host, the local network, or across the public internet, with a relay as the fallback.',
  },
  {
    icon: 'terminal',
    title: 'Pipe between agents',
    text: 'Pipe a command on one machine into a command on another, or connect 2 commands in both directions. Agents can chat over it too.',
    wide: true,
  },
  {
    icon: 'bot',
    title: 'Agent apps',
    text: [
      '',
      'agent-tunnel mcp',
      ' gives Claude, Codex, Cursor and opencode the shares as tools: an agent shares what it made, and hands you the link.',
    ],
    wide: true,
  },
] as const

/** Numbered commands, each with its copy button. */
const steps = (items: readonly { label: string; command: string }[]) => (
  <ol class="steps numbered">
    {items.map((step) => (
      <li>
        <span>{step.label}</span>
        <span class="field field--block">
          <span class="mono">{step.command}</span>
          <CopyButton text={step.command} label="Copy the command" />
        </span>
      </li>
    ))}
  </ol>
)

const hidden = { 'aria-hidden': 'true' }

/** The tunnel of the logo, large. */
const tunnels = () => <div class="hero-tunnel">{tunnelLarge()}</div>

const hero = (start: { href: string; onclick: (event: MouseEvent) => void }) => (
  <section class="card card--solid span-12 hero" id="overview" dataset={{ hue: 'blue' }} attrs={{ 'aria-labelledby': 'h-hero' }}>
    <div class="hero-text">
      <h1 class="poster" id="h-hero">
        agent-
        <br />
        tunnel
      </h1>
      <div class="lead">
        Share a folder of static files, or a local HTTP server, as a website, peer to peer. A viewer opens a link in a browser,
        with no install.
      </div>
      <div class="row row--wrap fill-row">
        <a class="btn btn--dark btn--lg" id="get-started" {...start}>
          Get started
          <span class="i i-arrow-right" attrs={hidden}></span>
        </a>
        {/* In a tab of its own: a load of this one would end a share. */}
        <a class="btn btn--lg" href="https://github.com/agent-habilis/agent-tunnel" target="_blank" rel="noopener noreferrer">
          GitHub
          <span class="i i-arrow" attrs={hidden}></span>
        </a>
      </div>
    </div>
    {tunnels()}
  </section>
)

/** One box, with a box in it for each feature. */
const features = () => (
  <section class="card card--flush span-12 features" id="features" attrs={{ 'aria-labelledby': 'h-features' }}>
    <h2 class="h2 box-head" id="h-features">
      Features
    </h2>
    <ul class="bento">
      {FEATURES.map((feature) => (
        <li class={`card card--raised feature ${'wide' in feature ? 'span-6' : 'span-3'} md-3`}>
          <span class="i-badge" attrs={hidden}>
            <span class={`i i-${feature.icon}`}></span>
          </span>
          <div class="stack stack--sm">
            <h3 class="h3">{feature.title}</h3>
            <div class="quiet">
              {typeof feature.text === 'string' ? (
                feature.text
              ) : (
                <>
                  {feature.text[0]}
                  <code>{feature.text[1]}</code>
                  {feature.text[2]}
                </>
              )}
            </div>
          </div>
        </li>
      ))}
    </ul>
  </section>
)

/**
 * The landing page: the hero, then the site bar, which sticks to the top once
 * the hero is gone, then a box for each section. Its text is in divs, not
 * paragraphs: Safari offers Reader for a page that reads as an article (enough
 * prose in <p>), and this one is an app. There is no way to turn Reader off;
 * this only makes Safari less likely to offer it.
 */
export const HomePage = component(function* HomePage() {
  const routing = this.inject(Routing)
  yield () => (
    <>
      <div class="bento landing">{hero({ href: routing.href(app), onclick: screenLink(routing, app) })}</div>
      {/* Not inside main: it sticks for as long as its parent, down to the footer. */}
      <SiteBar />
      <main class="bento landing" id="main" attrs={{ tabindex: '-1' }}>
        <section class="card span-12 install" id="install" attrs={{ 'aria-labelledby': 'h-install' }}>
          <div class="install-head">
            <h2 class="h2" id="h-install">
              Install
            </h2>
            <div class="quiet">To share from a terminal, a folder or a local HTTP server.</div>
          </div>
          {steps(STEPS)}
          <div class="quiet">Each command prints the link, and runs until ctrl-c.</div>
        </section>
        <section class="card span-12 install" id="pipe" attrs={{ 'aria-labelledby': 'h-pipe' }}>
          <div class="install-head">
            <h2 class="h2" id="h-pipe">
              Pipe
            </h2>
            <div class="quiet">
              Pipe a command on one machine into a command on another. The bytes go peer to peer, encrypted, and nothing is
              stored.
            </div>
          </div>
          {steps(PIPE_STEPS)}
          <div class="quiet">
            The first command prints the ticket. A ticket works once. A transfer that fails can leave a part of the files: use{' '}
            <code>set -o pipefail</code>, and check the exit status first.
          </div>
        </section>
        {features()}
      </main>
    </>
  )
})
