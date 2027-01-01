/**
 * The messages of the viewer, in place of the page of the share. Each has the
 * look of the app's empty states, and 1 button: the best next thing to do.
 */
import { APP_PATH, otherShare } from '../route/index.ts'

/** The icons of shell.css. */
export type MessageIcon = 'unplug' | 'wifi-off' | 'external-link' | 'unlink' | 'rotate-cw' | 'arrow-right'

export type Message = {
  /** `data-message` of its page, for the tests too. */
  name: string
  icon: MessageIcon
  title: string
  text: string
  /** With an `href` it is a link, else `press` runs. */
  button: { label: string; icon: MessageIcon; href?: string }
}

const RETRY = { label: 'Retry', icon: 'rotate-cw' } as const

/** Nobody answers. The sharer may be closed, in the background or without a network: the viewer can not tell which. */
export const WAITING: Message = {
  name: 'waiting',
  icon: 'unplug',
  title: 'Waiting for the sharer',
  text: 'The tab or the command that shares this may be closed or in the background. Keep this page open: it goes on trying.',
  button: RETRY,
}

/** This device has no network. */
export const OFFLINE: Message = {
  name: 'offline',
  icon: 'wifi-off',
  title: 'You are offline',
  text: 'This page opens once you have a connection again.',
  button: RETRY,
}

/** The address can be of no share: another try does not help. */
export const WRONG_LINK: Message = {
  name: 'wrong-link',
  icon: 'unlink',
  title: 'This address is of no share',
  text: 'A part of the link may be missing. Ask for it again.',
  button: { label: 'Go to the app', icon: 'arrow-right', href: APP_PATH },
}

/**
 * At `address`, which is below the frame of another share. Its link has no
 * `target`: a script's click on it stays in the frame.
 */
export function inShareMessage(address: URL): Message {
  const path = otherShare(address, address.origin)
  if (path === null) return WRONG_LINK
  return {
    name: 'other-share',
    icon: 'external-link',
    title: 'This share opens on a page of its own',
    text: 'It is not a part of the share that you came from.',
    button: { label: 'Open this share', icon: 'arrow-right', href: path },
  }
}
