#!/usr/bin/env bun
/**
 * Build the web app image and push it to a registry, as `:latest` and
 * `:<short-sha>`. Then print the digest, which a deploy pins.
 *
 *   AGENT_TUNNEL_IMAGE=<registry>/<name> bun scripts/web-image.ts
 *
 * `AGENT_TUNNEL_PLATFORM` is the platform of the host that runs it
 * (`linux/arm64` if unset). The tree must be clean: the sha tag says which
 * commit is in the image.
 */
import { ROOT, fail, run } from './tools.ts'

const IMAGE =
  process.env['AGENT_TUNNEL_IMAGE'] ?? fail(['error: set AGENT_TUNNEL_IMAGE to <registry>/<name>, the image to push.'])
const PLATFORM = process.env['AGENT_TUNNEL_PLATFORM'] ?? 'linux/arm64'

const git = (args: string[]) =>
  Bun.spawnSync(['git', ...args], { cwd: ROOT })
    .stdout.toString()
    .trim()

if (git(['status', '--porcelain'])) fail(['error: the tree has changes. Commit them first.'])
const sha = git(['rev-parse', '--short=8', 'HEAD'])

// `--ssh default`: the install of web/ clones visage, a private repo, with
// the SSH agent of this shell (Dockerfile, stage `deps`).
// The commit for /.well-known/version.json: the same as the sha tag.
const commit = ['--build-arg', `AGENT_TUNNEL_COMMIT=${sha}`]
run('docker', [
  'build',
  '--ssh',
  'default',
  '--platform',
  PLATFORM,
  ...commit,
  '-t',
  `${IMAGE}:latest`,
  '-t',
  `${IMAGE}:${sha}`,
  ROOT,
])
run('docker', ['push', `${IMAGE}:${sha}`])
run('docker', ['push', `${IMAGE}:latest`])

const inspect = Bun.spawnSync(['docker', 'image', 'inspect', `${IMAGE}:${sha}`, '--format', '{{index .RepoDigests 0}}'])
const digest = inspect.stdout.toString().trim().split('@')[1]
console.log(`\npushed ${IMAGE}:${sha}\npin    ${IMAGE}:${sha}@${digest}`)
