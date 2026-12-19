/**
 * The Share page: the sharer dashboard, the app at `/app/share/`. Idle, it has its own way to
 * share; sharing, it shows the link, the status, the upload and what the
 * viewers ask for.
 */
import { component, keyed } from 'visage-dom'

import { HIDDEN_IP, HISTORY, viewers as connected } from '../../connections.ts'
import { formatBytes, formatRate, formatRtt } from '../../utils/format.ts'
import { Picker } from '../../components/picker/index.tsx'
import { changeScreen } from '../../screen.ts'
import { confirmStop } from '../../components/stop-dialog/index.tsx'
import { BARS, phase, rate, samples, sent, served, session, stop, uptimeMs, viewers, type Session } from '../../state.ts'
import { copy } from '../../components/toast/index.tsx'

/** `42 s`, `3 min 4 s`, `1 h 2 min`. */
export function uptimeText(ms: number): string {
  const seconds = Math.floor(ms / 1000)
  if (seconds < 60) return `${seconds} s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} min ${seconds % 60} s`
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

export function modeText(current: Pick<Session, 'live' | 'watching'>): string {
  if (!current.live) return 'Snapshot: the files as they were when you picked them.'
  return `Live: each request reads the file as it is on disk now.${current.watching ? ' An edit reloads the open pages.' : ''}`
}

const Idle = component(function* () {
  yield () => (
    <section class="card span-12" id="app-idle" attrs={{ 'aria-labelledby': 'h-idle' }}>
      <div class="stack stack--loose">
        <div>
          <p class="kicker">Not sharing</p>
          <h1 class="h1" id="h-idle">
            Share a folder
          </h1>
        </div>
        <Picker hint="Keep this tab open while you share: it is the server." />
      </div>
    </section>
  )
})

const LinkCard = component<{ current: Session }>(function* (props) {
  const onStop = async () => {
    if (!(await confirmStop())) return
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
      <section class="card span-12" attrs={{ 'aria-labelledby': 'what' }}>
        <div class="stack">
          <div>
            <p class="kicker">Sharing</p>
            <h1 class="h2" id="what">
              {current.what}
            </h1>
          </div>
          <div class="row row--wrap link-row">
            <span class="field field--block grow">
              <input id="link" class="mono" type="text" readOnly value={current.link} attrs={{ 'aria-label': 'Viewer link' }} />
              <button id="copy" type="button" class="icon-btn" attrs={{ 'aria-label': 'Copy the viewer link' }} onclick={() => void copy(current.link)}>
                <span class="i i-copy"></span>
              </button>
            </span>
          </div>
          <div class="row row--wrap">
            <a id="open" class="btn btn--primary" href={current.link} target="_blank" rel="noopener">
              Open<span class="i i-arrow"></span>
            </a>
            <button id="stop" type="button" class="btn btn--danger" disabled={stopping} onclick={() => void onStop()}>
              {stopping ? 'Stopping…' : 'Stop sharing'}
            </button>
          </div>
          <p id="mode" class="quiet hint">
            {modeText(current)}
          </p>
          <p class="quiet hint">Keep this tab open: it is the server. A viewer can be on any machine.</p>
        </div>
      </section>
    )
  }
})

const StatusCard = component<{ current: Session }>(function* (props) {
  yield () => {
    const current = props.current
    return (
      <section class="card span-4 md-3" attrs={{ 'aria-labelledby': 'h-status' }}>
        <div class="stack">
          <h2 class="h3" id="h-status">
            Status
          </h2>
          <dl class="kv">
            <dt>Status</dt>
            <dd class="sharing-state">connected</dd>
            <dt>Viewers</dt>
            <dd id="st-viewers">{String(viewers.value)}</dd>
            <dt>Rate</dt>
            <dd id="st-rate">{formatRate(rate.value)}</dd>
            <dt>Sent</dt>
            <dd id="st-sent">{formatBytes(sent.value)}</dd>
            <dt>Uptime</dt>
            <dd id="st-uptime">{uptimeText(uptimeMs.value)}</dd>
            <dt>Mode</dt>
            <dd id="st-mode">{current.live ? (current.watching ? 'live, reloads' : 'live') : 'snapshot'}</dd>
          </dl>
        </div>
      </section>
    )
  }
})

const UploadCard = component(function* () {
  yield () => {
    const values = samples.value
    const top = Math.max(...values, 1)
    return (
      <section class="card span-8 md-3 upload" attrs={{ 'aria-labelledby': 'h-upload' }}>
        <div class="stack">
          <div class="row row--between row--top">
            <div>
              <p class="kicker" id="h-upload">
                Upload
              </p>
              <p class="figure" id="up-rate">
                {formatRate(rate.value)}
              </p>
            </div>
            <span class="quiet" id="up-sent">
              {`${formatBytes(sent.value)} sent`}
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
const ConnectionsCard = component(function* () {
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
          <ul class="connections" id="connections">
            {list.length === 0 ? (
              <li class="quiet connections-empty">No viewers yet. Open the link on another device to see it here.</li>
            ) : (
              keyed(
                list,
                (viewer) => viewer.id,
                (viewer) => {
                  const top = Math.max(...viewer.history, 1)
                  return (
                    <li class="connection">
                      <span class="connection-who">
                        <span class="strong">{viewer.name}</span>
                        <span class="quiet">{viewer.agent ?? '—'}</span>
                      </span>
                      <span class="connection-where">
                        {viewer.ip === HIDDEN_IP ? (
                          <span
                            class="quiet"
                            title="On the same network, a browser shows a random .local name in place of its IP, so that no site learns it."
                          >
                            {HIDDEN_IP}
                          </span>
                        ) : (
                          <span class="mono">{viewer.ip ?? '—'}</span>
                        )}
                        <span class="quiet">{viewer.path}</span>
                      </span>
                      <span class="connection-ping">{viewer.pingMs === null ? '—' : formatRtt(viewer.pingMs)}</span>
                      <span class="connection-rate">
                        <span>{formatRate(viewer.rate)}</span>
                        <span class="ticks" attrs={{ 'aria-hidden': 'true' }}>
                          {Array.from({ length: HISTORY }, (_, index) => {
                            const value = viewer.history[index - (HISTORY - viewer.history.length)] ?? 0
                            return <i style={{ '--v': `${Math.max(8, (value / top) * 100)}%` }}></i>
                          })}
                        </span>
                      </span>
                      <span class="connection-page mono">{viewer.page ?? '—'}</span>
                      <span class="connection-since quiet">{uptimeText(now - viewer.openedMs)}</span>
                    </li>
                  )
                },
              )
            )}
          </ul>
        </div>
      </section>
    )
  }
})

const ActivityCard = component(function* () {
  yield () => {
    const requests = served.value
    return (
      <section class="card span-12" attrs={{ 'aria-labelledby': 'h-activity' }}>
        <div class="stack">
          <h2 class="h3" id="h-activity">
            Activity
          </h2>
          <ul class="activity" id="activity">
            {requests.length === 0 ? (
              <li class="quiet activity-empty">No requests yet. Open the link to see them here.</li>
            ) : (
              keyed(
                requests,
                (request) => request.id,
                (request) => (
                  <li class="activity-row">
                    <span class="mono quiet">{request.method}</span>
                    <span class="mono activity-path">{request.path}</span>
                    <span class={`activity-status${request.status >= 400 ? ' activity-error' : ''}`}>{String(request.status)}</span>
                    <span class="quiet">{new Date(request.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                  </li>
                ),
              )
            )}
          </ul>
        </div>
      </section>
    )
  }
})

const Sharing = component<{ current: Session }>(function* (props) {
  yield () => (
    <div id="serving" class="span-12 bento">
      <LinkCard current={props.current} />
      <StatusCard current={props.current} />
      <UploadCard />
      <ConnectionsCard />
      <ActivityCard />
    </div>
  )
})

/** The page's content: the idle card, or the share. */
export const SharePage = component(function* () {
  yield () => {
    const current = session.value
    return (
      <main class="bento dashboard" id="app">
        {current ? <Sharing current={current} /> : <Idle />}
      </main>
    )
  }
})
