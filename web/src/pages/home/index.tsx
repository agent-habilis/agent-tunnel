/**
 * The Home page, the landing page at `/app/`: the hero with the picker, which
 * starts a share in place, the install steps, the features and the footer.
 */
import { component } from 'visage-dom'

import { HabilisLogo } from '../../components/habilis-logo/index.tsx'
import { Picker } from '../../components/picker/index.tsx'
import { copy } from '../../components/toast/index.tsx'

const HINT =
  'A live folder reads each file when a viewer asks for it, so your edits show on their next request. A folder is a snapshot of the files when you pick them.'

const STEPS = [
  { label: 'Install the binary', command: 'cargo install --git https://github.com/agent-habilis/agent-tunnel agent-tunnel' },
  { label: 'Share a folder of static files', command: 'agent-tunnel folder ./site' },
  { label: 'Or share a local HTTP server', command: 'agent-tunnel port 3000' },
]

const FEATURES = [
  { icon: 'network', title: 'Peer to peer', text: 'The bytes go from the provider to the viewer. The web server sends only the app.' },
  { icon: 'lock', title: 'Encrypted', text: 'Every tunnel runs over QUIC with TLS 1.3, inside a WebRTC data channel.' },
  { icon: 'globe', title: 'No install to view', text: 'A viewer needs only a browser. The address bar follows the pages of the shared site.' },
  { icon: 'folders', title: 'Folder or port', text: 'Share a folder of static files, or put a local HTTP server behind a link.' },
  { icon: 'devices', title: 'Terminal or tab', text: ['The provider is the ', 'agent-tunnel', ' binary, or this browser tab.'] },
  {
    icon: 'reload',
    title: 'Live reload',
    text: 'An edit on disk reloads the open pages, from the binary or a live folder in this tab. A CSS edit swaps the styles in place.',
  },
  { icon: 'film', title: 'Media', text: 'Byte ranges get a 206, so audio and video seek. A folder with no index gets a file listing.' },
  { icon: 'earth', title: 'Multi-machine', text: 'Same host, the local network, or across the public internet, with a relay as the fallback.' },
] as const

const SIBLINGS = [
  ['agent-gossip', 'https://agent-gossip.com'],
  ['agent-graph', 'https://github.com/agent-habilis/agent-graph'],
  ['agent-inject', 'https://github.com/agent-habilis/agent-inject'],
  ['agent-share', 'https://github.com/agent-habilis/agent-share'],
  ['habilis-network', 'https://github.com/agent-habilis/habilis-network'],
] as const

const hidden = { 'aria-hidden': 'true' }

export const HomePage = component(function* () {
  yield () => (
    <main class="bento" id="main">
      <section class="card span-12 hero" id="overview" attrs={{ 'aria-labelledby': 'h-hero' }}>
        <div class="row row--between row--top">
          <span class="badge" dataset={{ hue: 'green' }}>
            <span class="dot" dataset={{ hue: 'green' }}></span>Peer to peer
          </span>
          <span class="i-badge i-badge--lg hero-mark" attrs={hidden}>
            <span class="i i-tram"></span>
          </span>
        </div>
        <div class="stack stack--loose">
          <h1 class="poster" id="h-hero">
            agent-
            <br />
            tunnel
          </h1>
          <p class="lead">
            Share a folder as a website, from this tab. Viewers load it peer to peer, straight from your browser. No server
            stores a byte.
          </p>
          <Picker landing hint={HINT} />
        </div>
      </section>

      <section class="card card--spread span-12" id="install" attrs={{ 'aria-labelledby': 'h-install' }}>
        <div>
          <p class="kicker">From a terminal</p>
          <h2 class="h2" id="h-install">
            Install
          </h2>
        </div>
        <p>To share from a terminal, a folder or a local HTTP server:</p>
        <ol class="steps numbered">
          {STEPS.map((step) => (
            <li>
              <span>{step.label}</span>
              <span class="field field--block">
                <span class="mono">{step.command}</span>
                <button class="icon-btn" type="button" attrs={{ 'aria-label': 'Copy the command' }} onclick={() => void copy(step.command)}>
                  <span class="i i-copy"></span>
                </button>
              </span>
            </li>
          ))}
        </ol>
        <p class="quiet">Each command prints the link, and runs until ctrl-c.</p>
      </section>

      <div class="span-12 section-head" id="features">
        <h2 class="h1">Features</h2>
      </div>
      {FEATURES.map((feature) => (
        <section class="card feature span-3 md-3">
          <span class="i-badge" dataset={{ hue: 'blue' }} attrs={hidden}>
            <span class={`i i-${feature.icon}`}></span>
          </span>
          <div class="stack stack--sm">
            <h3 class="h3">{feature.title}</h3>
            <p>
              {typeof feature.text === 'string' ? (
                feature.text
              ) : (
                <>
                  {feature.text[0]}
                  <code>{feature.text[1]}</code>
                  {feature.text[2]}
                </>
              )}
            </p>
          </div>
        </section>
      ))}

      <footer class="card span-12 row row--wrap row--between site-footer">
        <a class="row habilis-link" href="https://agent-habilis.com" target="_blank" rel="noopener noreferrer">
          <HabilisLogo />
          <span class="stack stack--tight">
            <span class="strong">agent-habilis</span>
            <span class="label quiet">primitives for agents</span>
          </span>
        </a>
        <nav class="foot-links" attrs={{ 'aria-label': 'agent-habilis' }}>
          {SIBLINGS.map(([name, href]) => (
            <a class="btn btn--sm" href={href} target="_blank" rel="noopener noreferrer">
              {name}
            </a>
          ))}
        </nav>
      </footer>
    </main>
  )
})
