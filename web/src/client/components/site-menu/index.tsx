/**
 * The menu of the bar on a narrow screen of the docs, as on agent-gossip.com:
 * one list, with the pages of the docs below Docs. Only the open page is marked,
 * not Docs too. A `<details>`, so it opens with no script; the script closes it
 * on Escape, on a press outside, and on a move to another page.
 */
import { component } from 'visage-dom'
import { Routing } from 'visage-router'

import { app, docs, home } from '../../routes.tsx'
import { pathLink } from '../../screen.ts'

export type DocLink = { href: string; title: string; open: boolean }

export const SiteMenu = component<{ pages: DocLink[] }>(function* SiteMenu(props) {
  const routing = this.inject(Routing)
  const base = routing.href(home).replace(/\/$/, '')
  const link = (href: string, title: string, attrs: Record<string, string> = {}) => (
    <a class="pill" href={href} attrs={attrs}>
      {title}
    </a>
  )
  const shut = () => {
    const menu = document.querySelector<HTMLDetailsElement>('.site-menu')
    if (menu) menu.open = false
  }
  const move = pathLink(routing, base)
  if (!this.server) {
    const close = (event: Event) => {
      const menu = document.querySelector<HTMLDetailsElement>('.site-menu')
      if (!menu?.open) return
      if (event instanceof KeyboardEvent) {
        if (event.key !== 'Escape') return
        menu.querySelector('summary')?.focus()
      } else if (event.target instanceof Node && menu.contains(event.target)) return
      shut()
    }
    document.addEventListener('keydown', close, { signal: this.aborted })
    document.addEventListener('pointerdown', close, { signal: this.aborted })
  }
  yield () => (
    <details class="site-menu">
      <summary class="icon-btn" attrs={{ 'aria-label': 'Menu' }}>
        <span class="i i-menu" attrs={{ 'aria-hidden': 'true' }}></span>
      </summary>
      <div
        class="site-menu-panel glass"
        onclick={(event) => {
          move(event)
          if (event.defaultPrevented) shut()
        }}
      >
        {link(routing.href(home), 'Home')}
        {link(routing.href(docs), 'Docs', { id: 'menu-docs' })}
        <div class="site-menu-docs" attrs={{ role: 'group', 'aria-labelledby': 'menu-docs' }}>
          {props.pages.map(({ href, title, open }) => link(href, title, open ? { 'aria-current': 'page' } : {}))}
        </div>
        {link(routing.href(app), 'App')}
      </div>
    </details>
  )
})
