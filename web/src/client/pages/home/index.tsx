/**
 * The Home page, the landing page at `/`: the hero with the picker, which
 * starts a share in place, the install steps, the features and the footer.
 */
import { component } from 'visage-dom'

import { Picker } from '../../components/picker/index.tsx'
import { CopyButton } from '../../components/copy-button/index.tsx'
import { StatusBadge } from '../../components/status-badge/index.tsx'
import { session } from '../../state.ts'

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

/** This tab shares: the dashboard's badge, over the lead. Its own component, so a share starting or stopping re-renders it alone. */
const SharingBadge = component(function* () {
  yield () => (session.value ? <StatusBadge hue="green">Sharing</StatusBadge> : null)
})

/**
 * The landing page. Its text is in divs, not paragraphs: Safari offers Reader
 * for a page that reads as an article (enough prose in <p>), and this one is
 * an app. There is no way to turn Reader off; this only makes Safari less
 * likely to offer it.
 */
export const HomePage = component(function* HomePage() {
  yield () => (
    <main class="bento" id="main">
      <section class="card span-12 hero" id="overview" attrs={{ 'aria-labelledby': 'h-hero' }}>
        <div class="row row--between row--top">
          <h1 class="poster" id="h-hero">
            agent-
            <br />
            tunnel
          </h1>
          <span class="i-badge i-badge--lg hero-mark" attrs={hidden}>
            <span class="i i-tram"></span>
          </span>
        </div>
        <div class="stack hero-body">
          <div class="stack">
            <SharingBadge />
            <div class="lead">
              Pick a folder or a few files and get a link. Viewers load them peer to peer, straight from this tab. No server
              stores a byte.
            </div>
          </div>
          <Picker landing />
        </div>
      </section>

      <div class="span-12 section-head" id="install">
        <h2 class="h1" id="h-install">
          Install
        </h2>
      </div>
      <section class="card card--spread install span-12" attrs={{ 'aria-labelledby': 'h-install' }}>
        <div>To share from a terminal, a folder or a local HTTP server:</div>
        {steps(STEPS)}
        <div class="quiet">Each command prints the link, and runs until ctrl-c.</div>
      </section>

      <div class="span-12 section-head" id="pipe">
        <h2 class="h1" id="h-pipe">
          Pipe between agents
        </h2>
      </div>
      <section class="card card--spread install span-12" attrs={{ 'aria-labelledby': 'h-pipe' }}>
        <div>
          Pipe a command on one machine into a command on another. The bytes go peer to peer, encrypted, and nothing is stored.
        </div>
        {steps(PIPE_STEPS)}
        <div class="quiet">
          The first command prints the ticket. A ticket works once. A transfer that fails can leave a part of the files: use{' '}
          <code>set -o pipefail</code>, and check the exit status first.
        </div>
      </section>

      <div class="span-12 section-head" id="features">
        <h2 class="h1">Features</h2>
      </div>
      {FEATURES.map((feature) => (
        <section class={`card feature ${'wide' in feature ? 'span-6' : 'span-3'} md-3`}>
          <span class="i-badge" dataset={{ hue: 'blue' }} attrs={hidden}>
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
        </section>
      ))}
    </main>
  )
})
