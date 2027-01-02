/**
 * A layer over the page has a step of its own in the history, so that Back
 * closes it. The pages of a frame in the layer add steps after it, which the
 * page sees no number of: they all have the state of the layer's step.
 */
const KEY = 'agentTunnelLayer'

type State = Record<string, unknown> | null

/** The part of the Navigation API in use. It knows the steps of the page alone, without those of a frame. */
type Steps = {
  currentEntry: { key: string } | null
  traverseTo: (key: string) => { finished: Promise<unknown> }
}
const stepsOf = (view: Window) => (view as { navigation?: Steps }).navigation

/** More steps than a browser keeps. */
const MOST_STEPS = 60
/** A step back in the frame tells this page nothing. Long, as a step too many would leave the app. */
const STEP_MS = 500

/** The step of the page below the layer. */
let below: string | null = null

export function makeStep(view: Window = window): void {
  below = stepsOf(view)?.currentEntry?.key ?? null
  // The state of the router goes on with it: the page below is the same.
  view.history.pushState({ ...(view.history.state as State), [KEY]: true }, '')
}

/** Whether `state`, of the history or of a `popstate`, is of the layer, or of a step of a frame in it. */
export function isLayerStep(state: unknown): boolean {
  return (state as State)?.[KEY] === true
}

/**
 * The history is at the page below again, with `state`. After steps of a frame
 * Safari tells the event so, and leaves `history.state` as it was.
 */
export function settle(state: unknown, view: Window = window): void {
  if (isLayerStep(view.history.state)) view.history.replaceState(state, '')
}

/** Back to the page below, over all steps of the frame. */
export async function leaveStep(view: Window = window): Promise<void> {
  let left = !isLayerStep(view.history.state)
  let wake = () => {}
  const onStep = (event: PopStateEvent) => {
    left = !isLayerStep(event.state)
    if (left) settle(event.state, view)
    wake()
  }
  view.addEventListener('popstate', onStep)
  const stepped = (go: () => void) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, STEP_MS)
      wake = () => {
        clearTimeout(timer)
        resolve()
      }
      go()
    })
  const steps = stepsOf(view)
  const key = below
  // 1 step at a time without the API: the steps of the frame can not be counted once the person went back in it.
  if (!left && steps && key !== null) await stepped(() => void steps.traverseTo(key).finished.catch(() => {}))
  else for (let step = 0; !left && step < MOST_STEPS; step++) await stepped(() => view.history.back())
  view.removeEventListener('popstate', onStep)
}
