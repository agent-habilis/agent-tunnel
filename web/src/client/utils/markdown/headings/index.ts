import GithubSlugger from 'github-slugger'

/**
 * GitHub's heading ids, under the sanitizer's prefix, and a link on each to
 * its own place. The footnotes' own heading keeps the id it has.
 */
export function addHeadingAnchors(root: ParentNode): void {
  const slugger = new GithubSlugger()
  for (const heading of root.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    if (heading.classList.contains('sr-only')) continue
    const slug = slugger.slug(heading.textContent ?? '')
    if (slug === '') continue
    heading.id = `user-content-${slug}`
    const anchor = heading.ownerDocument.createElement('a')
    anchor.className = 'md-anchor'
    anchor.setAttribute('href', `#${slug}`)
    anchor.setAttribute('aria-label', `Link to this section: ${heading.textContent}`)
    heading.prepend(anchor)
  }
}
