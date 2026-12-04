// The catalogue of actions a step can `uses:`. Each entry knows its supported versions and how to run (and clean up
// after) itself on the runner machine. The `docker/*` actions drive the simulated Docker engine of the runner.
import { produce } from 'immer'
import { runBuild, runLogin, runPush, startEngine } from '../docker'
import { parseRef } from '../docker/format'
import { mkdirp, writeFile } from '../shell/fs'
import type { Hash, OutputLine, Tree, World } from '../types'
import { hashText } from '../util/hash'
import { join } from '../util/path'
import { span } from './duration'

/** What a step's action may know about the run it belongs to. */
export interface RunFacts {
  repo: string
  commit: Hash
  branch: string
  actor: string
  tree: Tree
}

export interface ActionCall {
  /** The one-machine world of this job's runner. */
  world: World
  machineId: string
  /** `with:` after expression substitution. */
  inputs: Record<string, string>
  facts: RunFacts
  /** `/home/runner/work/<repo>/<repo>` */
  workspace: string
}

export interface ActionOutcome {
  world: World
  log: OutputLine[]
  ok: boolean
  seconds: number
  /** Variables later steps see (`pythonLocation`), also listed in their `env:` block like on GitHub. */
  exportEnv?: Record<string, string>
}

export interface ActionDef {
  versions: string[]
  /** Inputs GitHub fills in itself; shown in the step's `with:` block next to the user's. */
  defaults?: (facts: RunFacts) => Record<string, string>
  run(call: ActionCall): ActionOutcome
  /** The "Post …" step GitHub adds when the action has cleanup work. */
  post?(call: ActionCall): ActionOutcome
}

const lines = (...texts: string[]): OutputLine[] => texts.map((text) => ({ text }))
const errorLine = (text: string): OutputLine => ({ text: `Error: ${text}`, tone: 'err' })

// ---- actions/checkout ----

const checkout: ActionDef = {
  versions: ['v3', 'v4'],
  defaults: (f) => ({ repository: f.repo, token: '***', 'ssh-strict': 'true', 'persist-credentials': 'true', clean: 'true', 'fetch-depth': '1' }),
  run({ world, machineId, facts, workspace }) {
    const next = produce(world, (w) => {
      const m = w.machines[machineId]
      mkdirp(m, workspace)
      for (const [path, content] of Object.entries(facts.tree)) writeFile(m, join(workspace, path), content)
    })
    return {
      world: next,
      ok: true,
      seconds: span(`checkout ${facts.commit}`, 1, 2),
      log: lines(
        `Syncing repository: ${facts.repo}`,
        'Getting Git version info',
        `Temporarily overriding HOME='/home/runner/work/_temp' before making global git config changes`,
        `Deleting the contents of '${workspace}'`,
        'Initializing the repository',
        'Disabling automatic garbage collection',
        'Setting up auth',
        'Fetching the repository',
        'Determining the checkout info',
        'Checking out the ref',
        `/usr/bin/git log -1 --format=%H`,
        facts.commit,
      ),
    }
  },
  post: ({ world, facts }) => ({
    world,
    ok: true,
    seconds: span(`post-checkout ${facts.commit}`, 0, 1),
    log: lines('Post job cleanup.', '/usr/bin/git version', 'git version 2.47.1', 'Cleaning up the runner workspace', `Removing auth for ${facts.repo}`),
  }),
}

// ---- actions/setup-python ----

/** Patch releases the runner image "has", so log lines read like the real thing. */
const PATCH: Record<string, number> = { '3.8': 20, '3.9': 21, '3.10': 15, '3.11': 9, '3.12': 7, '3.13': 1 }

function resolvePython(requested: string): string | null {
  const minor = /^3\.(\d+)/.exec(requested)
  const key = minor ? `3.${minor[1]}` : requested === '3.x' || requested === '3' ? '3.11' : ''
  return key in PATCH ? `${key}.${/^3\.\d+\.(\d+)$/.exec(requested)?.[1] ?? PATCH[key]}` : null
}

const setupPython: ActionDef = {
  versions: ['v4', 'v5'],
  defaults: () => ({ 'check-latest': 'false', token: '***', 'update-environment': 'true', 'allow-prereleases': 'false' }),
  run({ world, machineId, inputs, facts }) {
    const requested = inputs['python-version'] ?? '3.11'
    const version = resolvePython(requested)
    const seconds = span(`setup-python ${requested} ${facts.commit}`, 2, 5)
    if (!version) {
      return {
        world,
        ok: false,
        seconds,
        log: [
          { text: `Version ${requested} was not found in the local cache` },
          errorLine(`The version '${requested}' with architecture 'x64' was not found for Ubuntu 24.04.`),
          { text: 'The list of all available versions can be found here: https://raw.githubusercontent.com/actions/python-versions/main/versions-manifest.json', tone: 'err' },
        ],
      }
    }
    // The toolcache Python behaves like an activated venv: pip reports its real-looking site-packages path.
    const location = `/opt/hostedtoolcache/Python/${version}/x64`
    const next = produce(world, (w) => {
      const m = w.machines[machineId]
      mkdirp(m, `${location}/bin`)
      mkdirp(m, `${location}/lib/python3.11/site-packages`)
      m.python = { envs: { base: { kind: 'base', packages: {} }, [location]: { kind: 'venv', packages: {}, path: location } }, active: location }
    })
    return {
      world: next,
      ok: true,
      seconds,
      exportEnv: { pythonLocation: location, LD_LIBRARY_PATH: `${location}/lib` },
      log: lines('Installed versions', `  Successfully set up CPython (${version})`),
    }
  },
}

// ---- actions/cache ----

const cache: ActionDef = {
  versions: ['v3', 'v4'],
  run: ({ world, inputs, facts }) => ({
    world,
    ok: true,
    seconds: span(`cache ${inputs.key} ${facts.commit}`, 1, 2),
    log: lines(`Cache not found for input keys: ${inputs.key ?? ''}`),
  }),
}

// ---- Docker ----

const DOCKER_HUB = 'docker.io'

/** Splits a multi-value input (`tags`, `build-args`): one entry per line or comma, blanks dropped. */
const listInput = (value: string | undefined) => (value ?? '').split(/[\n,]/).map((v) => v.trim()).filter(Boolean)

const dockerLog = (log: OutputLine[]): OutputLine[] => log.map((l) => ({ ...l }))

const setupBuildx: ActionDef = {
  versions: ['v2', 'v3'],
  defaults: () => ({ driver: 'docker-container', install: 'false', use: 'true', 'cache-binary': 'true', 'github-token': '***' }),
  run({ world, machineId, facts }) {
    return {
      world: startEngine(world, machineId),
      ok: true,
      seconds: span(`buildx ${facts.commit}`, 1, 3),
      log: lines(
        'Docker info',
        '  Server Version: 27.4.1',
        '  Storage Driver: overlayfs',
        'Download buildx from GitHub Releases',
        'Docker plugin mode',
        'Buildx version: v0.19.3',
        'Creating a new builder instance',
        '  /usr/bin/docker buildx create --name builder-' + hashText(`builder ${facts.commit}`).slice(0, 8) + ' --driver docker-container --buildkitd-flags --allow-insecure-entitlement network.host --use',
        'Booting builder',
        'Inspect builder',
        '  Name:   builder',
        '  Driver: docker-container',
        '  Status: running',
      ),
    }
  },
}

const loginAction: ActionDef = {
  versions: ['v2', 'v3'],
  defaults: () => ({ ecr: 'auto', logout: 'true' }),
  run({ world, machineId, inputs, facts }) {
    const seconds = span(`docker-login ${facts.commit}`, 0, 1)
    const fail = (message: string, log: OutputLine[] = []): ActionOutcome => ({ world, ok: false, seconds, log: [...log, errorLine(message)] })
    const registry = inputs.registry || DOCKER_HUB
    if (!['docker.io', 'index.docker.io', 'registry-1.docker.io'].includes(registry)) {
      return fail(`registry ${registry} is not supported in this simulation (only Docker Hub)`)
    }
    const username = inputs.username ?? ''
    const password = inputs.password ?? ''
    if (!username || !password) return fail('Username and password required')
    const r = runLogin(world, machineId, username, password)
    if (!r.ok) {
      const message = r.log.map((l) => l.text).join('\n').trim()
      return fail(message, lines('Logging into Docker Hub...'))
    }
    return { world: r.world, ok: true, seconds, log: lines('Logging into Docker Hub...', 'Login Succeeded!') }
  },
  post: ({ world, machineId, facts }) => ({
    world: produce(world, (w) => {
      const engine = w.machines[machineId].docker
      if (engine) {
        delete engine.auths[DOCKER_HUB]
        delete engine.authTokens?.[DOCKER_HUB]
      }
    }),
    ok: true,
    seconds: span(`post-docker-login ${facts.commit}`, 0, 1),
    log: lines('Post job cleanup.', 'Logging out from Docker Hub...', 'Removing login credentials for https://index.docker.io/v1/'),
  }),
}

const buildPush: ActionDef = {
  versions: ['v4', 'v5', 'v6'],
  defaults: () => ({ push: 'false', 'github-token': '***' }),
  run({ world, machineId, inputs, facts, workspace }) {
    const seconds = span(`build-push ${facts.commit}`, 5, 20)
    const tags = listInput(inputs.tags)
    const push = inputs.push === 'true'
    const context = join(workspace, inputs.context && inputs.context !== '.' ? inputs.context : '')
    const dockerfileLabel = inputs.file || 'Dockerfile'
    const buildArgs: Record<string, string> = {}
    for (const arg of listInput(inputs['build-args'])) {
      const eq = arg.indexOf('=')
      buildArgs[eq < 0 ? arg : arg.slice(0, eq)] = eq < 0 ? '' : arg.slice(eq + 1)
    }
    const flags = [...tags.map((t) => `--tag ${t}`), ...(inputs.target ? [`--target ${inputs.target}`] : []), ...Object.entries(buildArgs).map(([k, v]) => `--build-arg ${k}=${v}`), ...(push ? ['--push'] : []), inputs.context || '.']
    const log: OutputLine[] = lines(`/usr/bin/docker buildx build ${flags.join(' ')}`)
    const failed = (world: World, message: string): ActionOutcome => ({ world, ok: false, seconds, log: [...log, errorLine(`buildx failed with: ${message}`)] })
    if (push && !tags.length) return failed(world, 'ERROR: tag is needed when pushing to registry')

    const engineUp = startEngine(world, machineId)
    const built = runBuild(engineUp, machineId, {
      context,
      dockerfile: dockerfileLabel.startsWith('/') ? dockerfileLabel : join(context, dockerfileLabel),
      dockerfileLabel,
      tags,
      noCache: inputs['no-cache'] === 'true',
      target: inputs.target || undefined,
      buildArgs,
    })
    log.push(...dockerLog(built.log))
    if (!built.ok) {
      const reason = [...built.log].reverse().find((l) => l.text.startsWith('ERROR:'))
      return failed(built.world, reason?.text ?? 'ERROR: failed to solve')
    }
    if (!push) return { world: built.world, ok: true, seconds, log }

    let current = built.world
    for (const tag of tags) {
      const loggedIn = (current.machines[machineId].docker?.auths ?? {})[DOCKER_HUB]
      const pushed = runPush(current, machineId, tag)
      if (!pushed.ok) {
        const detail = loggedIn
          ? 'push access denied, repository does not exist or may require authorization: server message: insufficient_scope: authorization failed'
          : `unexpected status from POST request to https://registry-1.docker.io/v2/${parseRef(tag).repo}/blobs/uploads/: 401 Unauthorized`
        return failed(current, `ERROR: failed to solve: failed to push ${tag}: ${detail}`)
      }
      current = pushed.world
      const ref = parseRef(tag)
      const digest = current.registry.repos[ref.repo]?.tags[ref.tag]?.digest
      log.push(
        { text: ` => pushing layers` },
        { text: ` => pushing manifest for ${DOCKER_HUB}/${ref.repo}:${ref.tag}@${digest}` },
      )
    }
    return { world: current, ok: true, seconds, log }
  },
}

/** Keyed by `owner/name`. */
export const ACTIONS: Record<string, ActionDef> = {
  'actions/checkout': checkout,
  'actions/setup-python': setupPython,
  'actions/cache': cache,
  'docker/login-action': loginAction,
  'docker/setup-buildx-action': setupBuildx,
  'docker/build-push-action': buildPush,
}

export type Resolved = { name: string; def: ActionDef } | { error: string }

/** Looks up `uses: owner/name@version` like the runner's "Prepare all required actions" does. */
export function resolveAction(uses: string): Resolved {
  if (uses.startsWith('./') || uses.startsWith('docker://')) return { error: `Unable to resolve action \`${uses}\`: local and docker:// actions are not supported in this simulation` }
  const [name, version] = uses.split('@')
  const def = ACTIONS[name]
  if (!def || !version) return { error: `Unable to resolve action \`${uses}\`, repository not found` }
  if (!def.versions.includes(version)) return { error: `Unable to resolve action \`${uses}\`, unable to find version \`${version}\`` }
  return { name, def }
}

/** A stand-in commit SHA for "Download action repository" lines. */
export const actionSha = (uses: string) => hashText(`action ${uses}`)
