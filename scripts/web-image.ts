#!/usr/bin/env bun
/**
 * Build the web app image for the homelab and push it to the Gitea registry,
 * as `:latest` and `:<short-sha>`. Then print the digest that the homelab
 * stack pins.
 *
 * The tree must be clean: the sha tag says which commit is in the image.
 */
import { ROOT, fail, run } from './tools.ts'

const IMAGE = 'srvc-gitea.tetra-ostrich.ts.net/caiogondim/agent-tunnel-web'
/** nyc-macmini2 runs Linux on arm64. */
const PLATFORM = 'linux/arm64'

const git = (args: string[]) => Bun.spawnSync(['git', ...args], { cwd: ROOT }).stdout.toString().trim()

if (git(['status', '--porcelain'])) fail(['error: the tree has changes. Commit them first.'])
const sha = git(['rev-parse', '--short=8', 'HEAD'])

run('docker', ['build', '--platform', PLATFORM, '-t', `${IMAGE}:latest`, '-t', `${IMAGE}:${sha}`, ROOT])
run('docker', ['push', `${IMAGE}:${sha}`])
run('docker', ['push', `${IMAGE}:latest`])

const inspect = Bun.spawnSync(['docker', 'image', 'inspect', `${IMAGE}:${sha}`, '--format', '{{index .RepoDigests 0}}'])
const digest = inspect.stdout.toString().trim().split('@')[1]
console.log(`\npushed ${IMAGE}:${sha}\npin    ${IMAGE}:${sha}@${digest}`)
