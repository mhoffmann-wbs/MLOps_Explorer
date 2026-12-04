// `docker build`: parses the Dockerfile, sends the context, runs every instruction on a build machine and prints
// BuildKit-style progress. Layers are cached by key (parent key + instruction + copied content), so the first
// instruction whose input changed rebuilds everything after it.
import { produce } from 'immer'
import { emit, print, type Ctx } from '../context'
import { findRepo } from '../git/repo'
import { isDir, isFile } from '../shell/fs'
import { createWorld, exec } from '../world'
import type { BuildRecord, BuildStep, ImageConfig, Layer, Machine, OutputLine } from '../types'
import { span } from '../ci/duration'
import { basename, join, normalize } from '../util/path'
import { baseDigest } from './bases'
import { DockerfileError, expandVars, parseDockerfile, parseKeyValues, splitWords, type Dockerfile, type Instruction, type Stage } from './dockerfile'
import { formatSize, parseRef, refString, sha64 } from './format'
import { applyLayerToMachine, diffMachines, ensureEngine, filesSize, imageId, imageMachine, imageSize, packagesFromFiles, resolveImage, tagImage } from './images'
import { resolveUser, unknownUser } from './users'
import { globToRegExp, isIgnored, parseDockerignore } from './ignore'
import { installedBytes } from './packages'
import { plain, pullImage } from './registry'

export interface BuildOptions {
  /** Build context directory (absolute). */
  context: string
  /** Absolute path of the Dockerfile, and the name as the user typed it (for messages). */
  dockerfile: string
  dockerfileLabel: string
  /** `-t` references; none = an untagged image. */
  tags: string[]
  noCache: boolean
  target?: string
  buildArgs: Record<string, string>
}

export interface BuildResult {
  ok: boolean
  /** Id of the image when the build worked. */
  image?: string
}

/** A build step that failed; carries what BuildKit prints under the step. */
class StepFailure extends Error {
  readonly log: string[]
  readonly showLog: boolean
  constructor(message: string, log: string[] = [], showLog = true) {
    super(message)
    this.log = log
    this.showLog = showLog
  }
}

const SECONDS = (n: number) => `${n.toFixed(1)}s`

// ---- build context ----

interface BuildContext {
  /** Context-relative path → content, after `.dockerignore`. */
  files: Record<string, string>
  bytes: number
}

/** `.git` weighs the sum of every distinct file version in the history, a little per commit. */
function gitBytes(m: Machine, root: string): number {
  const repo = findRepo(m, root)
  if (!repo || repo.root !== root) return 0
  const seen = new Set<string>()
  let bytes = 0
  for (const commit of Object.values(repo.commits)) {
    bytes += 160
    for (const [path, content] of Object.entries(commit.tree)) {
      const key = `${path}\u0000${content}`
      if (!seen.has(key)) {
        seen.add(key)
        bytes += content.length
      }
    }
  }
  return bytes
}

function readContext(m: Machine, dir: string): BuildContext {
  const prefix = dir === '/' ? '/' : `${dir}/`
  const ignoreFile = m.files[join(dir, '.dockerignore')]
  const patterns = ignoreFile ? parseDockerignore(ignoreFile) : []
  const files: Record<string, string> = {}
  let bytes = 0
  for (const [path, content] of Object.entries(m.files)) {
    if (!path.startsWith(prefix)) continue
    const rel = path.slice(prefix.length)
    if (isIgnored(patterns, rel)) continue
    files[rel] = content
    bytes += content.length
  }
  if (!isIgnored(patterns, '.git')) bytes += gitBytes(m, dir)
  return { files, bytes }
}

// ---- stages ----

interface StageState {
  stage: Stage
  layers: Layer[]
  config: ImageConfig
  /** Cache key of the last instruction. */
  key: string
  /** The filesystem after the last layer; built lazily. */
  machine: Machine | null
  /** ARG values visible in this stage. */
  args: Record<string, string>
  cmdSet: boolean
  /** True while every layer so far came from the cache. */
  allCached: boolean
}

const cloneConfig = (c: ImageConfig): ImageConfig => ({
  workdir: c.workdir,
  env: { ...c.env },
  cmd: c.cmd && [...c.cmd],
  entrypoint: c.entrypoint && [...c.entrypoint],
  exposed: [...c.exposed],
  ...(c.user !== undefined ? { user: c.user } : {}),
  ...(c.labels ? { labels: { ...c.labels } } : {}),
})

const quote = (arg: string) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`)

/** The shell command a RUN instruction executes. */
const runCommand = (i: Instruction) => (i.json ? i.json.map(quote).join(' ') : i.args)

/** What BuildKit names the process in a failure: `/bin/sh -c pip …` for shell form. */
const processName = (i: Instruction) => (i.json ? i.json.join(' ') : `/bin/sh -c ${i.args}`)

function machineOf(s: StageState): Machine {
  s.machine ??= imageMachine(s.layers, s.config, { id: 'build', host: 'buildkitsandbox', label: 'build' })
  return s.machine
}

function push(s: StageState, layer: Layer, cached: boolean) {
  s.layers.push(layer)
  s.key = layer.id.slice(7)
  if (s.machine) s.machine = applyLayerToMachine(s.machine, layer)
  s.allCached &&= cached
}

const metaLayer = (key: string, instruction: string): Layer => ({ id: `sha256:${key}`, instruction, size: 0, files: {} })

/** Source files of a COPY: from the build context, or from an earlier stage's filesystem. */
function sourceFiles(inst: Instruction, states: StageState[], context: BuildContext): Record<string, string> {
  const from = inst.flags.from
  if (!from) return context.files
  const other = states.find((s) => s.stage.name === from.toLowerCase() || String(s.stage.index) === from)
  if (!other) throw new StepFailure(`COPY --from=${from} is not supported in this simulation: name an earlier build stage (FROM … AS name)`, [], false)
  const out: Record<string, string> = {}
  for (const [p, c] of Object.entries(machineOf(other).files)) out[p.slice(1)] = c
  return out
}

/** Resolves COPY/ADD to the files it writes (absolute destination → content) and a hash of what it read. */
function copyFiles(inst: Instruction, state: StageState, states: StageState[], context: BuildContext): { files: Record<string, string>; hash: string } {
  const vars = { ...state.config.env, ...state.args }
  const words = (inst.json ?? splitWords(inst.args)).map((w) => expandVars(w, vars))
  const dest = words[words.length - 1]
  const sources = words.slice(0, -1)
  const pool = sourceFiles(inst, states, context)
  const destAbs = normalize(dest.startsWith('/') ? dest : `${state.config.workdir}/${dest}`)
  const destIsDir = /(^|\/)\.{0,2}$/.test(dest) || sources.length > 1 || machineOf(state).dirs[destAbs] === true
  const out: Record<string, string> = {}
  const read: string[] = []
  for (const src of sources) {
    if (/^https?:\/\//.test(src)) throw new StepFailure('ADD with a URL is not supported in this simulation', [], false)
    const clean = src.replace(/^\.?\/+/, '').replace(/\/+$/, '').replace(/^\.$/, '')
    const hits = Object.keys(pool).flatMap((p) => {
      const entry = entryFor(clean, p)
      return entry === null ? [] : [{ p, entry }]
    })
    if (!hits.length) throw new StepFailure(`failed to compute cache key: "/${clean}": not found`, [], false)
    const single = !/[*?[]/.test(clean) && sources.length === 1 && hits.length === 1 && hits[0].entry === hits[0].p
    for (const { p, entry } of hits) {
      read.push(`${p}\u0000${pool[p]}`)
      // A file lands in the destination folder (or becomes the destination file); a folder's contents are merged in.
      if (entry === p) out[single && !destIsDir ? destAbs : join(destAbs, basename(p))] = pool[p]
      else out[join(destAbs, p.slice(entry === '' ? 0 : entry.length + 1))] = pool[p]
    }
  }
  return { files: out, hash: sha64(`${destAbs}\n${read.sort().join('\n')}`) }
}

/** The top-level match of `src` for a file `p`: the file itself or the folder containing it; null if `p` isn't part of the source. */
function entryFor(src: string, p: string): string | null {
  if (src === '') return ''
  if (!/[*?[]/.test(src)) return p === src ? p : p.startsWith(`${src}/`) ? src : null
  const re = globToRegExp(src)
  const parts = p.split('/')
  for (let i = 1; i <= parts.length; i++) {
    const prefix = parts.slice(0, i).join('/')
    if (re.test(prefix)) return prefix
  }
  return null
}

// ---- executing one instruction ----

/** Run one RUN on the build machine; the new layer holds the files and packages it changed. */
function runStep(inst: Instruction, state: StageState, key: string): Layer {
  const before = machineOf(state)
  const account = resolveUser(state.config.user, before.files)
  if (!account) throw new StepFailure(unknownUser(state.config.user!), [], false)
  const prepared = produce(before, (d) => {
    d.cwd = state.config.workdir
    d.user = account.name
    d.home = account.home
    d.env = { ...state.config.env, ...state.args, HOME: account.home, HOSTNAME: 'buildkitsandbox' }
  })
  const world = createWorld([prepared])
  const result = exec(world, prepared.id, runCommand(inst))
  if (result.exitCode !== 0) {
    const log = result.output.map((l) => l.text)
    throw new StepFailure(`process "${processName(inst)}" did not complete successfully: exit code: ${result.exitCode}`, log)
  }
  const after = result.world.machines[prepared.id]
  const files = diffMachines(prepared, after)
  const added = Object.keys(after.python?.envs.base.packages ?? {}).filter((n) => !(n in (prepared.python?.envs.base.packages ?? {})))
  // pip records packages on the environment; their files already sit in `files`.
  const size = filesSize(files) + added.reduce((sum, n) => sum + installedBytes(n), 0)
  const packages = Object.fromEntries(added.map((n) => [n, after.python!.envs.base.packages[n]]))
  return { id: `sha256:${key}`, instruction: inst.text, size, files, ...(added.length ? { packages } : {}) }
}

function seconds(inst: Instruction, layer: Layer, key: string): number {
  if (inst.cmd === 'RUN') {
    const pkgBytes = Object.keys(layer.packages ?? {}).reduce((sum, n) => sum + installedBytes(n) / 4, 0)
    return Math.round((0.2 + pkgBytes / 3_000_000 + span(key, 0, 9) / 10) * 10) / 10
  }
  if (inst.cmd === 'COPY' || inst.cmd === 'ADD') return span(key, 0, 2) / 10
  return 0
}

// ---- output ----

/** One progress row: `name` left, the time right-aligned at a fixed column. */
function row(prefix: string, name: string, secs: number | null, tone?: OutputLine['tone']): OutputLine {
  const text = `${prefix}${name}`
  return { text: secs === null ? text : `${text.padEnd(62)} ${SECONDS(secs)}`, ...(tone ? { tone } : {}) }
}

const dockerRef = (ref: string) => {
  const p = parseRef(ref)
  return `docker.io/${p.repo.includes('/') ? p.repo : `library/${p.repo}`}:${p.tag}`
}

const stepLabel = (stage: Stage, n: number, total: number, multi: boolean) => (multi ? `[${stage.name ?? `stage-${stage.index}`} ${n}/${total}]` : `[${n}/${total}]`)

/** Lines BuildKit prints under a failing step: its log, then the Dockerfile around the failing line. */
function failureReport(label: string, inst: Instruction, error: StepFailure, dockerfileText: string, dockerfileLabel: string): OutputLine[] {
  const out: OutputLine[] = []
  const err = (text: string): OutputLine => ({ text, tone: 'err' })
  out.push(err('------'), err(` > ${label} ${inst.text}:`))
  if (error.showLog) error.log.forEach((l, i) => out.push(err(`${(0.4 + i * 0.37).toFixed(3)} ${l}`)))
  out.push(err('------'), err(`${dockerfileLabel}:${inst.line}`), err(''), err('--------------------'))
  const lines = dockerfileText.split('\n')
  for (let n = Math.max(1, inst.line - 2); n <= Math.min(lines.length, inst.line + 2); n++) {
    out.push(err(`${String(n).padStart(4)} | ${n === inst.line ? '>>> ' : '    '}${lines[n - 1]}`))
  }
  out.push(err('--------------------'))
  return out
}

// ---- the build ----

/** Builds an image on the machine's engine (which must be running). Prints BuildKit-style output; never throws for user errors. */
export function buildImage(ctx: Ctx, opts: BuildOptions): BuildResult {
  const m = ctx.machine
  const engine = ensureEngine(m)
  const clock = ctx.world.clock
  const err = (text: string) => ctx.out.push({ text, tone: 'err' })
  const record = (partial: Partial<BuildRecord>) => {
    engine.lastBuild = { time: clock, context: opts.context, tags: opts.tags.map((t) => refString(parseRef(t))), ok: false, contextSize: 0, steps: [], ...partial }
  }
  const fail = (message: string, partial: Partial<BuildRecord> = {}): BuildResult => {
    record({ error: message, ...partial })
    emit(ctx, { type: 'docker', machine: m.id, action: 'build', ref: opts.tags[0], ok: false })
    ctx.exitCode = 1
    return { ok: false }
  }

  if (!isDir(m, opts.context)) {
    err(`ERROR: unable to prepare context: path "${opts.context}" not found`)
    return fail('context not found')
  }
  if (!isFile(m, opts.dockerfile)) {
    print(ctx, '[+] Building 0.0s (0/0)')
    err(`ERROR: failed to solve: failed to read dockerfile: open ${opts.dockerfileLabel}: no such file or directory`)
    return fail('failed to read dockerfile')
  }
  const dockerfileText = m.files[opts.dockerfile]
  const rows: OutputLine[] = []
  const topLevel = () => rows.filter((r) => r.text.startsWith(' => ') && !r.text.startsWith(' => =>')).length
  rows.push(row(' => ', `[internal] load build definition from ${basename(opts.dockerfile)}`, 0))
  rows.push(row(' => => ', `transferring dockerfile: ${dockerfileText.length}B`, 0, 'muted'))

  let df: Dockerfile
  try {
    df = parseDockerfile(dockerfileText)
  } catch (e) {
    if (!(e instanceof DockerfileError)) throw e
    print(ctx, `[+] Building 0.0s (${topLevel()}/${topLevel()}) FINISHED`)
    ctx.out.push(...rows)
    err(`ERROR: failed to solve: ${e.message}`)
    return fail(e.message)
  }

  const context = readContext(m, opts.context)
  const ignoreText = m.files[join(opts.context, '.dockerignore')]
  rows.push(row(' => ', '[internal] load .dockerignore', 0))
  rows.push(row(' => => ', `transferring context: ${ignoreText ? ignoreText.length : 2}B`, 0, 'muted'))
  const warnings: OutputLine[] = df.unsupported.map((u) => ({ text: `WARNING: ${u.cmd} (line ${u.line}) is not supported in this simulation and was skipped`, tone: 'hint' as const }))

  // Which stages are needed for the target: the target itself and whatever it builds on or copies from.
  const target = opts.target ? df.stages.find((s) => s.name === opts.target!.toLowerCase()) : df.stages[df.stages.length - 1]
  if (!target) {
    print(ctx, `[+] Building 0.0s (${topLevel()}/${topLevel()}) FINISHED`)
    ctx.out.push(...rows)
    err(`ERROR: failed to solve: target stage "${opts.target}" could not be found`)
    return fail(`target stage "${opts.target}" could not be found`)
  }
  const needed = neededStages(df, target)

  const steps: BuildStep[] = []
  const states: StageState[] = []
  const unusedArgs = new Set(Object.keys(opts.buildArgs))
  let total = 0
  let failed: { error: StepFailure; label: string; inst: Instruction } | null = null
  let contextRowAdded = false

  for (const stage of df.stages) {
    const multi = df.stages.length > 1
    const supported = stage.instructions
    const stepCount = 1 + supported.filter((i) => ['RUN', 'COPY', 'ADD', 'WORKDIR'].includes(i.cmd)).length
    const everyStep = (status: BuildStep['status']) => {
      steps.push({ stage: stage.name ?? String(stage.index), instruction: `FROM ${stage.from}`, line: stage.fromLine, status, seconds: 0, size: 0 })
      for (const i of supported) steps.push({ stage: stage.name ?? String(stage.index), instruction: i.text, line: i.line, status, seconds: 0, size: 0 })
    }
    if (!needed.has(stage.index) || failed) {
      everyStep('skipped')
      continue
    }

    // FROM: a previous stage, a local image, or a pull.
    const fromArg = expandVars(stage.from, { ...df.globalArgs, ...opts.buildArgs })
    const earlier = states.find((s) => s.stage.name === fromArg.toLowerCase())
    let state: StageState
    let fromSeconds = 0
    let fromCached = true
    const fromLines: OutputLine[] = []
    if (earlier) {
      state = { stage, layers: [...earlier.layers], config: cloneConfig(earlier.config), key: earlier.key, machine: earlier.machine, args: {}, cmdSet: false, allCached: earlier.allCached }
      fromLines.push(row(' => ', `${stepLabel(stage, 1, stepCount, multi)} FROM ${earlier.stage.name}`, 0))
    } else {
      const local = fromArg === 'scratch' ? undefined : resolveImage(m, fromArg)
      let image = local && plain(local)
      const ref = dockerRef(fromArg)
      if (fromArg !== 'scratch' && !image) {
        const pulled = pullImage(ctx, fromArg)
        if (!pulled.ok) {
          const message = pulled.kind === 'tag' ? `${fromArg}: failed to resolve source metadata for ${ref}: ${ref}: not found` : `${fromArg}: failed to resolve source metadata for ${ref}: pull access denied, repository does not exist or may require authorization: server message: insufficient_scope: authorization failed`
          rows.push(row(' => ', `ERROR [internal] load metadata for ${ref}`, 0.4))
          print(ctx, `[+] Building 0.4s (${topLevel()}/${topLevel()}) FAILED`)
          ctx.out.push(...rows)
          err(`ERROR: failed to solve: ${message}`)
          everyStep('failed')
          return fail(message, { steps, contextSize: context.bytes })
        }
        image = pulled.image
        fromCached = false
        fromSeconds = span(`pull ${fromArg}`, 30, 120) / 10
        rows.push(row(' => ', `[internal] load metadata for ${ref}`, span(`meta ${fromArg}`, 3, 12) / 10))
        fromLines.push(row(' => ', `${stepLabel(stage, 1, stepCount, multi)} FROM ${ref}@${baseDigest(fromArg).slice(0, 19)}…`, fromSeconds))
        fromLines.push(row(' => => ', `resolve ${ref}@${baseDigest(fromArg).slice(0, 19)}…`, 0, 'muted'))
        for (const id of pulled.layers.slice(0, 3)) fromLines.push(row(' => => ', `sha256:${id}… ${formatSize(image.size / pulled.layers.length)} / ${formatSize(image.size / pulled.layers.length)}`, 0.5 + span(id, 0, 20) / 10, 'muted'))
        fromLines.push(row(' => => ', `extracting sha256:${pulled.layers[0]}…`, 0.6, 'muted'))
      } else {
        if (fromArg !== 'scratch') rows.push(row(' => ', `[internal] load metadata for ${ref}`, 0))
        fromLines.push(row(' => ', `CACHED ${stepLabel(stage, 1, stepCount, multi)} FROM ${ref}@${baseDigest(fromArg).slice(0, 19)}…`, 0))
      }
      const layers = image ? image.layers.map((l) => ({ ...l })) : []
      const config: ImageConfig = image ? cloneConfig(image.config) : { workdir: '/', env: {}, cmd: null, entrypoint: null, exposed: [] }
      state = { stage, layers, config, key: sha64(`from ${image?.id ?? 'scratch'}`), machine: null, args: {}, cmdSet: false, allCached: fromCached }
    }
    states.push(state)
    rows.push(...fromLines)
    total += fromSeconds
    steps.push({ stage: stage.name ?? String(stage.index), instruction: `FROM ${stage.from}`, line: stage.fromLine, status: fromCached ? 'cached' : 'built', seconds: fromSeconds, size: earlier ? 0 : imageSize(state.layers) })

    let n = 1
    for (const inst of supported) {
      if (failed) {
        steps.push({ stage: stage.name ?? String(stage.index), instruction: inst.text, line: inst.line, status: 'skipped', seconds: 0, size: 0 })
        continue
      }
      const vars = { ...state.config.env, ...state.args }
      const visible = ['RUN', 'COPY', 'ADD', 'WORKDIR'].includes(inst.cmd)
      if (visible) n++
      const label = stepLabel(stage, n, stepCount, multi)
      let extra = ''
      let copied: ReturnType<typeof copyFiles> | null = null
      let argText = inst.text
      try {
        if (inst.cmd === 'COPY' || inst.cmd === 'ADD') {
          copied = copyFiles(inst, state, states, context)
          extra = copied.hash
        } else if (inst.cmd === 'ARG') {
          const [name, def] = inst.args.split('=')
          const value = opts.buildArgs[name.trim()] ?? def?.replace(/^(["'])(.*)\1$/, '$2') ?? df.globalArgs[name.trim()] ?? ''
          unusedArgs.delete(name.trim())
          state.args[name.trim()] = value
          argText = `ARG ${name.trim()}=${value}`
        }
      } catch (e) {
        if (!(e instanceof StepFailure)) throw e
        if (!contextRowAdded && !inst.flags.from) addContextRows()
        rows.push(row(' => ', `ERROR ${label} ${inst.text}`, 0))
        steps.push({ stage: stage.name ?? String(stage.index), instruction: inst.text, line: inst.line, status: 'failed', seconds: 0, size: 0 })
        failed = { error: e, label, inst }
        continue
      }
      const key = sha64(`${state.key}|${argText}|${extra}`)
      const hit = opts.noCache ? undefined : engine.cache[key]
      let layer = hit && plain(hit)
      const cached = !!layer
      let secs = 0
      if (!layer) {
        try {
          layer = produceLayer(inst, state, key, copied, vars)
          secs = seconds(inst, layer, key)
          engine.cache[key] = layer
        } catch (e) {
          if (!(e instanceof StepFailure)) throw e
          if (!contextRowAdded && inst.cmd === 'COPY') addContextRows()
          const failSecs = inst.cmd === 'RUN' ? 1 + span(key, 0, 30) / 10 : 0
          total += failSecs
          rows.push(row(' => ', `ERROR ${label} ${inst.text}`, failSecs))
          steps.push({ stage: stage.name ?? String(stage.index), instruction: inst.text, line: inst.line, status: 'failed', seconds: failSecs, size: 0 })
          failed = { error: e, label, inst }
          continue
        }
      } else layer = { ...layer }
      if ((inst.cmd === 'COPY' || inst.cmd === 'ADD') && !inst.flags.from && !contextRowAdded) addContextRows()
      applyConfig(inst, state, vars)
      if (visible) rows.push(row(' => ', `${cached ? 'CACHED ' : ''}${label} ${inst.text}`, secs, cached ? 'muted' : undefined))
      total += secs
      steps.push({ stage: stage.name ?? String(stage.index), instruction: inst.text, line: inst.line, status: cached ? 'cached' : 'built', seconds: secs, size: layer.size })
      push(state, layer, cached)
    }
  }

  function addContextRows() {
    contextRowAdded = true
    rows.push(row(' => ', '[internal] load build context', 0.1))
    rows.push(row(' => => ', `transferring context: ${formatSize(context.bytes)}`, 0.1, 'muted'))
  }

  if (failed) {
    const f = failed as { error: StepFailure; label: string; inst: Instruction }
    print(ctx, `[+] Building ${SECONDS(total)} (${topLevel()}/${topLevel()}) FAILED`)
    ctx.out.push(...rows)
    ctx.out.push(...warnings, ...failureReport(f.label, f.inst, f.error, dockerfileText, opts.dockerfileLabel))
    err(`ERROR: failed to solve: ${f.error.message}`)
    return fail(f.error.message, { steps, contextSize: context.bytes })
  }

  // Export: the target stage becomes the image.
  const final = states.find((s) => s.stage === target)!
  const id = imageId(final.layers, final.config)
  const exportSecs = final.allCached ? 0 : 0.2 + span(id, 0, 6) / 10
  total += exportSecs
  engine.images[id] ??= { id, tags: [], layers: final.layers, config: final.config, created: clock, size: imageSize(final.layers) }
  for (const t of opts.tags) tagImage(engine, id, t)
  rows.push(row(' => ', 'exporting to image', exportSecs))
  rows.push(row(' => => ', 'exporting layers', exportSecs, 'muted'))
  rows.push(row(' => => ', `writing image ${id.slice(0, 19)}…`, 0, 'muted'))
  for (const t of opts.tags) rows.push(row(' => => ', `naming to ${dockerRef(t)}`, 0, 'muted'))
  const count = topLevel()
  print(ctx, `[+] Building ${SECONDS(total)} (${count}/${count}) FINISHED`)
  ctx.out.push(...rows)
  ctx.out.push(...warnings)
  if (unusedArgs.size) ctx.out.push({ text: `[Warning] One or more build-args [${[...unusedArgs].join(' ')}] were not consumed`, tone: 'hint' })
  record({ ok: true, image: id, steps, contextSize: context.bytes })
  emit(ctx, { type: 'docker', machine: m.id, action: 'build', ref: opts.tags[0] ?? id, ok: true })
  return { ok: true, image: id }
}

/** Stage indices needed to build `target`: itself, its base stages and the stages it copies from. */
function neededStages(df: Dockerfile, target: Stage): Set<number> {
  const needed = new Set<number>()
  const visit = (stage: Stage) => {
    if (needed.has(stage.index)) return
    needed.add(stage.index)
    const byName = (name: string) => df.stages.find((s) => s.name === name.toLowerCase() || String(s.index) === name)
    const base = df.stages.find((s) => s.name === stage.from.toLowerCase() && s.index < stage.index)
    if (base) visit(base)
    for (const i of stage.instructions) {
      const dep = i.flags.from ? byName(i.flags.from) : undefined
      if (dep && dep.index < stage.index) visit(dep)
    }
  }
  visit(target)
  return needed
}

/** Creates the layer for an instruction that missed the cache. Metadata instructions give an empty layer. */
function produceLayer(inst: Instruction, state: StageState, key: string, copied: { files: Record<string, string> } | null, vars: Record<string, string>): Layer {
  switch (inst.cmd) {
    case 'RUN':
      return runStep(inst, state, key)
    case 'COPY':
    case 'ADD': {
      const files = copied!.files
      // Copying installed packages (`COPY --from=builder /install /usr/local`) brings their full installed size along.
      const packages = packagesFromFiles(files)
      const size = filesSize(files) + Object.keys(packages).reduce((sum, n) => sum + installedBytes(n), 0)
      return { id: `sha256:${key}`, instruction: inst.text, size, files, ...(Object.keys(packages).length ? { packages } : {}) }
    }
    case 'WORKDIR': {
      const dir = expandVars(inst.args, vars)
      const abs = normalize(dir.startsWith('/') ? dir : `${state.config.workdir}/${dir}`)
      return { id: `sha256:${key}`, instruction: inst.text, size: 0, files: { [`${abs}/`]: '' } }
    }
    default:
      return metaLayer(key, inst.text)
  }
}

/** The image configuration an instruction changes (WORKDIR, ENV, CMD, …), applied whether or not the layer was cached. */
function applyConfig(inst: Instruction, state: StageState, vars: Record<string, string>) {
  const { config } = state
  switch (inst.cmd) {
    case 'WORKDIR': {
      const dir = expandVars(inst.args, vars)
      config.workdir = normalize(dir.startsWith('/') ? dir : `${config.workdir}/${dir}`)
      break
    }
    case 'ENV':
      for (const [k, v] of Object.entries(parseKeyValues(inst.args))) config.env[k] = expandVars(v, vars)
      break
    case 'USER':
      config.user = expandVars(inst.args.trim(), vars)
      break
    case 'LABEL':
      config.labels = { ...config.labels, ...parseKeyValues(inst.args) }
      break
    case 'EXPOSE':
      for (const p of splitWords(inst.args)) config.exposed.push(p.includes('/') ? p : `${p}/tcp`)
      break
    case 'CMD':
      config.cmd = inst.json ?? ['/bin/sh', '-c', inst.args]
      state.cmdSet = true
      break
    case 'ENTRYPOINT':
      config.entrypoint = inst.json ?? ['/bin/sh', '-c', inst.args]
      if (!state.cmdSet) config.cmd = null
      break
    default:
  }
}
