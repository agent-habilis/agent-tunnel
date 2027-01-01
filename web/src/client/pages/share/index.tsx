/**
 * The Share page, the app at `/app`. At its start, a person shares from
 * this tab, or joins a share. While this tab shares, it is the
 * sharer dashboard: the link, the status, the transfer and what the viewers
 * ask for.
 */
import { component } from 'visage-dom'

import { InfoTip } from '../../components/info-tip/index.tsx'
import { HIDDEN_IP, viewers as connected } from '../../connections/index.ts'
import { formatBytes, formatRate, formatRtt, modeText, modeWord } from '../../utils/format/index.ts'
import { Rate } from '../../components/rate/index.tsx'
import { SiteBar } from '../../components/site-bar/index.tsx'
import { StatusBadge } from '../../components/status-badge/index.tsx'
import { Join } from '../../components/join/index.tsx'
import { Picker } from '../../components/picker/index.tsx'
import { openPreview, SharePreview } from '../../components/share-preview/index.tsx'
import { changeScreen } from '../../screen.ts'
import { confirmStop, StopDialog } from '../../components/stop-dialog/index.tsx'
import { BARS, phase, prepare, rate, samples, sent, served, session, stop, uptimeMs, viewers, type Session } from '../../state.ts'
import { copy } from '../../components/toast/index.tsx'

/** `42 s`, `3 min 4 s`, `1 h 2 min`. */
export function uptimeText(ms: number): string {
  const seconds = Math.floor(ms / 1000)
  if (seconds < 60) return `${seconds} s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} min ${seconds % 60} s`
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

/**
 * An empty list: visage's empty state, an icon, a title and a line. Once the
 * list has rows it stays, unseen, in the same cell of the frame as the list:
 * the card keeps the height it had, so the first row does not shrink it, and
 * a longer list still grows it.
 */
const EmptyList = component<{ icon: string; title: string; children: string; ghost: boolean }>(function* EmptyList(props) {
  yield () => (
    <div class="empty" dataset={{ ghost: String(props.ghost) }} attrs={props.ghost ? { 'aria-hidden': 'true' } : {}}>
      <span class="i-badge" attrs={{ 'aria-hidden': 'true' }}>
        <span class={`i i-${props.icon}`}></span>
      </span>
      <h3 class="h3">{props.title}</h3>
      <p>{props.children}</p>
    </div>
  )
})

const LinkCard = component<{ current: Session }>(function* LinkCard(props) {
  const onStop = async () => {
    if (!(await confirmStop())) return
    // The page stays, back at its start.
    await stop((apply) =>
      changeScreen(() => {
        apply()
        window.scrollTo({ top: 0 })
      }),
    )
  }
  yield () => {
    const current = props.current
    const stopping = phase.value === 'stopping'
    return (
      <section class="card span-12" attrs={{ 'aria-labelledby': 'h-share' }}>
        <div class="stack">
          <h2 class="h3" id="h-share">
            Share
          </h2>
          <div class="row row--wrap link-row">
            <span class="field field--block grow">
              <input id="link" class="mono" type="text" readOnly value={current.link} attrs={{ 'aria-label': 'Viewer link' }} />
              <button
                id="copy"
                type="button"
                class="icon-btn"
                attrs={{ 'aria-label': 'Copy the viewer link' }}
                onclick={() => void copy(current.link)}
              >
                <span class="i i-copy"></span>
              </button>
            </span>
          </div>
          {/* On a phone or tablet only (home.css), where the system stops a tab that is not in front. */}
          <p class="quiet keep-open">Keep this tab open and in front. The share pauses when you leave it.</p>
          <div class="row row--wrap fill-row">
            <a
              id="open"
              class="btn btn--primary"
              href={current.link}
              target="_blank"
              rel="noopener"
              onclick={(event) => openPreview(event, current.link)}
            >
              Open<span class="i i-arrow"></span>
            </a>
            <button id="stop" type="button" class="btn btn--danger" disabled={stopping} onclick={() => void onStop()}>
              {stopping ? 'Stopping…' : 'Stop sharing'}
            </button>
          </div>
        </div>
      </section>
    )
  }
})

const StatusCard = component<{ current: Session }>(function* StatusCard(props) {
  yield () => {
    const current = props.current
    return (
      <section class="card card--spread span-4 md-3" attrs={{ 'aria-labelledby': 'h-status' }}>
        <div class="row row--between">
          <h2 class="h3" id="h-status">
            Status
          </h2>
          <StatusBadge hue="green">connected</StatusBadge>
        </div>
        <dl class="kv">
          <dt>Viewers</dt>
          <dd id="st-viewers">{String(viewers.value)}</dd>
          <dt>Rate</dt>
          <dd id="st-rate">
            <Rate bytesPerSecond={rate.value} />
          </dd>
          <dt>Peak</dt>
          <dd id="st-peak">
            <Rate bytesPerSecond={Math.max(...samples.value)} />
          </dd>
          <dt>Sent</dt>
          <dd id="st-sent">{formatBytes(sent.value)}</dd>
          <dt>Uptime</dt>
          <dd id="st-uptime">{uptimeText(uptimeMs.value)}</dd>
          <dt>Started</dt>
          <dd id="st-started">{new Date(current.started).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</dd>
          <dt>Mode</dt>
          <dd id="st-mode" class="info-cell">
            <InfoTip id="mode" label="About this mode">
              {modeText(current.live)}
            </InfoTip>
            <span>{modeWord(current.live)}</span>
          </dd>
        </dl>
      </section>
    )
  }
})

/** What the share sends: the rate in a badge, with an arrow for its way, and the last minute in bars. As the Transfer card of a listing. */
const TransferCard = component(function* TransferCard() {
  yield () => {
    const values = samples.value
    const top = Math.max(...values, 1)
    return (
      <section class="card span-8 md-3 transfer" attrs={{ 'aria-labelledby': 'h-transfer' }}>
        <div class="stack">
          <div class="row row--between">
            <h2 class="h3" id="h-transfer">
              Transfer
            </h2>
            {/* Dim at 0, white while bytes go. */}
            <span class="badge" id="up-rate" title="Upload" dataset={rate.value > 0 ? { hue: 'white' } : {}}>
              <span attrs={{ 'aria-hidden': 'true' }}>↑</span>
              <Rate bytesPerSecond={rate.value} />
            </span>
          </div>
          <div class="bars" id="up-bars" attrs={{ 'aria-hidden': 'true' }}>
            {Array.from({ length: BARS }, (_, index) => (
              <i class="bar" title={formatRate(values[index]!)} style={{ '--v': `${(values[index]! / top) * 100}%` }}></i>
            ))}
          </div>
          <div class="row row--between label quiet">
            <span>1 min ago</span>
            <span>now</span>
          </div>
        </div>
      </section>
    )
  }
})

/** The viewers, 1 row per connection: who, from where, how fast, and on what page. */
const ConnectionsCard = component(function* ConnectionsCard() {
  yield () => {
    const list = connected.value
    const now = Date.now()
    return (
      <section class="card span-12" attrs={{ 'aria-labelledby': 'h-connections' }}>
        <div class="stack">
          <div class="row row--between">
            <h2 class="h3" id="h-connections">
              Connections
            </h2>
            <span class="quiet">{list.length === 1 ? '1 viewer' : `${list.length} viewers`}</span>
          </div>
          <div class="list-frame">
            <EmptyList icon="devices" title="No viewers yet" ghost={list.length > 0}>
              Open the link on another device to see it here.
            </EmptyList>
            <ul class="connections" id="connections">
              {list.map((viewer) => (
                <li class="connection" key={viewer.id}>
                  <span class="connection-who">
                    <span class="strong">{viewer.name}</span>
                    <span class="quiet">{viewer.agent ?? '—'}</span>
                  </span>
                  <span class="connection-where">
                    <span>{viewer.path}</span>
                    {viewer.ip === HIDDEN_IP ? (
                      <span
                        class="quiet"
                        title="On the same network, a browser shows a random .local name in place of its IP, so that no site learns it."
                      >
                        {HIDDEN_IP}
                      </span>
                    ) : (
                      <span class="mono quiet">{viewer.ip ?? '—'}</span>
                    )}
                  </span>
                  <span class="connection-speed">
                    <span>{viewer.pingMs === null ? '—' : formatRtt(viewer.pingMs)}</span>
                    <span class="quiet">
                      <Rate bytesPerSecond={viewer.rate} />
                    </span>
                  </span>
                  <span class="connection-page mono">{viewer.page ?? '—'}</span>
                  <span class="connection-since quiet">{uptimeText(now - viewer.openedMs)}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    )
  }
})

const ActivityCard = component(function* ActivityCard() {
  yield () => {
    const requests = served.value
    return (
      <section class="card span-12" attrs={{ 'aria-labelledby': 'h-activity' }}>
        <div class="stack">
          <h2 class="h3" id="h-activity">
            Activity
          </h2>
          <div class="list-frame">
            <EmptyList icon="activity" title="No requests yet" ghost={requests.length > 0}>
              Open the link to see them here.
            </EmptyList>
            <ul class="activity" id="activity">
              {requests.map((request) => (
                <li class="activity-row" key={request.id}>
                  <span class="mono quiet">{request.method}</span>
                  <span class="mono activity-path">{request.path}</span>
                  <span class={`activity-status${request.status >= 400 ? ' activity-error' : ''}`}>{String(request.status)}</span>
                  <span class="quiet">
                    {new Date(request.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    )
  }
})

const Sharing = component<{ current: Session }>(function* Sharing(props) {
  yield () => (
    <div id="serving" class="span-12 bento">
      <LinkCard current={props.current} />
      <StatusCard current={props.current} />
      <TransferCard />
      <ConnectionsCard />
      <ActivityCard />
      <SharePreview />
    </div>
  )
})

const start = () => (
  <div class="span-12 bento" id="start">
    <section class="card card--spread span-6" attrs={{ 'aria-labelledby': 'h-start' }}>
      <div class="stack">
        <h2 class="h3" id="h-start">
          Share
        </h2>
        <div class="quiet">Pick a folder or a few files and get a link. The share runs for as long as this tab is open.</div>
      </div>
      <Picker />
    </section>
    <section class="card card--spread span-6" attrs={{ 'aria-labelledby': 'h-join' }}>
      <div class="stack">
        <h2 class="h3" id="h-join">
          Join
        </h2>
        <div class="quiet">Paste a link that somebody shared with you.</div>
      </div>
      <Join />
    </section>
  </div>
)

/** The server renders the start. */
export const SharePage = component(function* SharePage() {
  // A share needs the wasm: load it now, and a pick then starts at once.
  if (!this.server) prepare()
  yield () => {
    const current = session.value
    return (
      <>
        <SiteBar />
        <main class="bento dashboard" id="main" attrs={{ tabindex: '-1' }}>
          {/* For a screen reader: the bar and the boxes say it to the eye. */}
          <h1 class="visually-hidden">{current ? 'Dashboard' : 'App'}</h1>
          {current ? <Sharing current={current} /> : start()}
        </main>
        <StopDialog />
      </>
    )
  }
})
