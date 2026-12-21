/**
 * The Cloudflare config of the agent-tunnel.net zone, as plain data: the
 * code is the source of truth, not the dashboard. `bun scripts/cloudflare.ts`
 * compares it with the zone and replaces each phase that differs. Rules are
 * in the shape of the rulesets API
 * (`PUT /zones/{id}/rulesets/phases/{phase}/entrypoint`).
 *
 * The app is resolved in the browser, so the edge serves it all from its
 * cache and the origin is hit once per deploy:
 *
 * - Every shell path, `/share/<hash>/<path>`, is the same page. A rewrite
 *   sends them all to `/share/` before the cache, so 1 copy answers every
 *   hash. The address bar keeps the real path, which the page reads.
 * - The origin marks what the edge may keep (s-maxage on the pages, scripts
 *   and styles; no-cache on redirects and 404s), and the cache rule follows
 *   it. A deploy purges the cache (`bun scripts/cloudflare.ts purge`).
 * - A frame's navigation to a root-absolute URL, `/about`, is sent back below
 *   the frame by the origin, from its referrer: it never comes from the cache.
 */

export const ZONE = 'agent-tunnel.net'

export interface Rule {
  ref: string
  description: string
  expression: string
  action: string
  action_parameters?: Record<string, unknown>
  enabled: true
}

const SITE = `http.host eq "${ZONE}"`

/** The shells, not the frames below `/share/_site/`, which the service worker answers. */
export const SHELL_PATHS = `http.request.uri.path wildcard "/share/*/*" and not starts_with(http.request.uri.path, "/share/_site/")`

export const PHASES: Record<string, Rule[]> = {
  http_request_transform: [
    {
      ref: 'shell-one-copy',
      description: 'Every shell path is the same page: serve /share/, so 1 cached copy answers every hash',
      expression: `(${SITE} and ${SHELL_PATHS})`,
      action: 'rewrite',
      action_parameters: { uri: { path: { value: '/share/' } } },
      enabled: true,
    },
  ],
  http_request_cache_settings: [
    {
      ref: 'cache-the-app',
      description: 'Cache what the origin lets the edge keep (s-maxage), until a deploy purges it',
      expression: `(${SITE})`,
      action: 'set_cache_settings',
      action_parameters: { cache: true, edge_ttl: { mode: 'respect_origin' } },
      enabled: true,
    },
    {
      ref: 'frame-navigations',
      description: "A frame's navigation goes to the origin, which sends it back below the frame",
      expression: `(${SITE} and any(http.request.headers["sec-fetch-dest"][*] eq "iframe"))`,
      action: 'set_cache_settings',
      action_parameters: { cache: false },
      enabled: true,
    },
  ],
}

/** The fields of a rule that zone.ts sets: the API adds ids and versions. */
export function comparable(rule: Partial<Rule>): Omit<Rule, 'enabled'> & { enabled: boolean } {
  return {
    ref: rule.ref ?? '',
    description: rule.description ?? '',
    expression: rule.expression ?? '',
    action: rule.action ?? '',
    ...(rule.action_parameters ? { action_parameters: rule.action_parameters } : {}),
    enabled: rule.enabled ?? true,
  }
}

/** Do the live rules of a phase differ from the ones here? Key order does not count. */
export function differs(wanted: readonly Rule[], live: readonly Partial<Rule>[]): boolean {
  const canonical = (value: unknown): string =>
    JSON.stringify(value, (_, v) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
        : v,
    )
  return canonical(wanted.map(comparable)) !== canonical(live.map(comparable))
}
