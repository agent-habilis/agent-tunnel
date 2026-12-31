/**
 * A page of the docs: the pages at the left, the article, and its sections at
 * the right, as on agent-gossip.com. The Markdown (src/docs) is HTML already in
 * this chunk: the macro runs while the build bundles it.
 */
import { component, disposable } from 'visage-dom'
import { Routing } from 'visage-router'

import { CopyButton } from '../../components/copy-button/index.tsx'
import { SiteBar } from '../../components/site-bar/index.tsx'
import { SiteMenu, outerLink } from '../../components/site-menu/index.tsx'
import { home } from '../../routes.tsx'
import { pathLink } from '../../screen.ts'
import { SITE_TITLE, docTitle } from '../../utils/title/index.ts'
import type { Block } from '../../../server/docs/index.ts'
import { readDocs } from '../../../server/docs/index.ts' with { type: 'macro' }

export const PAGES = await readDocs()

/** The last group of the menu. Not pages: the pager does not go to them. */
const LINKS = [
  { title: 'GitHub', href: 'https://github.com/agent-habilis/agent-tunnel' },
  { title: 'Changelog', href: 'https://github.com/agent-habilis/agent-tunnel/releases' },
  { title: 'Discord', href: 'https://discord.gg/Y88YJwEeuZ' },
]

const hidden = { 'aria-hidden': 'true' }
/** Safari reads a list with no markers as plain text, unless it has its role. */
const LIST = { role: 'list' }

export const DocsPage = component(function* DocsPage() {
  const routing = this.inject(Routing)
  /** The address of a path of this site, below the frame where the site is itself shared. */
  const base = routing.href(home).replace(/\/$/, '')
  const piece = (block: Block) => {
    switch (block.kind) {
      case 'html':
        return <div class="prose-part" innerHTML={block.html.replaceAll('href="/', `href="${base}/`)}></div>
      case 'code':
        return (
          <div class="code-block">
            <pre>
              <code>{block.text}</code>
            </pre>
            <CopyButton text={block.text} label="Copy the code" />
          </div>
        )
      case 'steps':
        return (
          <ol class="connected-steps" attrs={LIST}>
            {block.steps.map((step) => (
              <li>{step.map(piece)}</li>
            ))}
          </ol>
        )
    }
  }
  const at = () =>
    Math.max(
      0,
      PAGES.findIndex((page) => page.href === routing.location.value.pathname),
    )
  // The document is 1 for the whole site: its title follows the page.
  using _title = disposable(() => {
    if (!this.server) document.title = SITE_TITLE
  })
  yield () => {
    const page = PAGES[at()]!
    const previous = PAGES[at() - 1]
    const next = PAGES[at() + 1]
    if (!this.server) document.title = docTitle(page.title)
    const links = PAGES.map(({ href, title }) => ({ href: base + href, title, open: href === page.href }))
    return (
      <>
        <SiteBar menu={<SiteMenu pages={links} links={LINKS} />} />
        {/* Every link in here moves with no load: a share of this tab runs on. */}
        <div class="docs" onclick={pathLink(routing, base)}>
          <nav class="docs-side sidebar" attrs={{ 'aria-labelledby': 'h-docs' }}>
            <h2 class="eyebrow" id="h-docs">
              Docs
            </h2>
            <ul attrs={LIST}>
              {links.map(({ href, title, open }) => (
                <li>
                  <a class="pill" href={href} attrs={open ? { 'aria-current': 'page' } : {}}>
                    {title}
                  </a>
                </li>
              ))}
            </ul>
            <h2 class="eyebrow" id="h-links">
              Links
            </h2>
            <ul attrs={{ ...LIST, 'aria-labelledby': 'h-links' }}>
              {LINKS.map((link) => (
                <li>{outerLink(link)}</li>
              ))}
            </ul>
          </nav>

          <main class="article" id="main" attrs={{ tabindex: '-1' }}>
            <article>{page.content.map(piece)}</article>
            <nav class="pager" attrs={{ 'aria-label': 'Pages' }}>
              {previous ? (
                <a class="btn btn--lg" href={base + previous.href}>
                  <span class="i i-arrow-left" attrs={hidden}></span>
                  {previous.title}
                </a>
              ) : (
                <span></span>
              )}
              {next && (
                <a class="btn btn--primary btn--lg" href={base + next.href}>
                  {next.title}
                  <span class="i i-arrow-right" attrs={hidden}></span>
                </a>
              )}
            </nav>
          </main>

          <nav class="toc" attrs={{ 'aria-labelledby': 'h-toc' }}>
            <h2 class="eyebrow" id="h-toc">
              On this page
            </h2>
            <ul attrs={LIST}>
              {page.headings.map(({ id, title }) => (
                <li>
                  <a href={`#${id}`}>{title}</a>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </>
    )
  }
})
