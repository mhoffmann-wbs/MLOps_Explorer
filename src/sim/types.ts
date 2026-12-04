// The contract between the simulation engine and the UI. Everything here is plain, serialisable data:
// a World is immutable (immer-frozen) and every executed command produces a new one.

export type Hash = string

/** A snapshot of files, keyed by path relative to the repository root (`src/clean.py`). */
export type Tree = Readonly<Record<string, string>>

export interface Person {
  name: string
  email: string
}

export interface Commit {
  hash: Hash
  parents: Hash[]
  tree: Tree
  message: string
  author: Person
  /** World clock (seconds) when the commit was made. */
  time: number
  /** Monotonic creation order; breaks ties between commits made in the same second (log order, graph layout). */
  seq: number
}

export type Head = { type: 'branch'; name: string } | { type: 'detached'; hash: Hash }

export interface ReflogEntry {
  hash: Hash
  /** As git writes it, e.g. `commit: feat: add cleaner`, `checkout: moving from main to feature/x`. */
  message: string
}

export interface StashEntry {
  hash: Hash
  message: string
  base: Hash
  index: Tree
  worktree: Tree
}

export interface Tag {
  target: Hash
  /** Set for annotated tags (`git tag -a v1.0 -m "…"`). */
  message?: string
  tagger?: Person
  time?: number
}

/** A multi-step operation that stopped on a conflict and waits for `--continue` / `--abort`. */
export type Operation =
  | { kind: 'merge'; theirs: Hash; message: string }
  | { kind: 'cherry-pick' | 'revert'; commit: Hash; remaining: Hash[]; origHead: Hash; mainline?: number }
  | {
      kind: 'rebase'
      /** Branch being rebased (null when HEAD was detached). */
      branch: string | null
      origHead: Hash
      onto: Hash
      ontoLabel: string
      current: Hash
      remaining: Hash[]
    }

export interface Remote {
  url: string
}

export interface Repo {
  /** Absolute path of the working tree root on its machine (`/home/you/weather-cleaner`). */
  root: string
  commits: Record<Hash, Commit>
  branches: Record<string, Hash>
  /** Remote-tracking branches, `origin/main` → hash (filled by fetch/push in M4). */
  remoteBranches: Record<string, Hash>
  remotes: Record<string, Remote>
  tags: Record<string, Tag>
  head: Head
  /** The staging area as a full snapshot, like git's index. */
  index: Tree
  /** Paths with unresolved conflicts; `git add` removes them. */
  unmerged: string[]
  op: Operation | null
  /** HEAD reflog, newest first. */
  reflog: ReflogEntry[]
  /** Newest first (`stash@{0}`). */
  stash: StashEntry[]
  config: Record<string, string>
}

export interface Machine {
  id: string
  label: string
  /** Shown in the prompt: `you@laptop`. */
  user: string
  host: string
  home: string
  cwd: string
  /** Previous working directory, for `cd -`. */
  oldCwd: string
  /** Absolute path → content. */
  files: Record<string, string>
  /** Every directory that exists, as absolute paths (files' parents included). */
  dirs: Record<string, true>
  /** Repositories on this machine, keyed by their root path. */
  repos: Record<string, Repo>
  globalConfig: Record<string, string>
  /** Python environments; absent means a fresh system Python with nothing installed. */
  python?: PythonState
  /** Extra environment variables (`$NAME` in commands). Set on CI runners from `env:`; laptops have none. */
  env?: Record<string, string>
  /** The Docker engine (Docker Desktop on laptops, the preinstalled engine on CI runners); absent = not installed. */
  docker?: DockerEngine
  /** Set while `docker run -it … sh` / `docker exec -it` is attached: commands go into that container until `exit`. */
  attached?: string
  /** True for the machine inside a container (root user, its own filesystem): a smaller command set, no git or docker. */
  isContainer?: boolean
  /** With `attached`: the shell is the container's main process (`docker run -it … sh`), so `exit` also stops the container. */
  attachedMain?: boolean
}

export interface PyEnv {
  kind: 'base' | 'conda' | 'venv'
  /** Installed packages: name → version. */
  packages: Record<string, string>
  /** Folder of a venv (absolute). */
  path?: string
}

export interface PythonState {
  /** 'base', a conda env name, or a venv's absolute path. */
  envs: Record<string, PyEnv>
  active: string
}

// ---- GitHub ----

export interface GhUser {
  login: string
  name: string
  email: string
  /** Registered public keys (the full `ssh-ed25519 AAAA… comment` line). */
  sshKeys: { title: string; key: string; added: number }[]
}

export interface BranchProtection {
  /** Changes must go through a pull request (direct pushes are rejected). */
  requirePullRequest: boolean
  requiredApprovals: number
  /** Status checks (CI) must pass before merging. */
  requireChecks: boolean
}

export interface GhRepo {
  owner: string
  name: string
  description: string
  private: boolean
  /** `owner/name` of the repository this one was forked from. */
  forkOf: string | null
  defaultBranch: string
  commits: Record<Hash, Commit>
  branches: Record<string, Hash>
  tags: Record<string, Tag>
  collaborators: string[]
  protection: Record<string, BranchProtection>
  secrets: Record<string, { value: string; updated: number }>
  /** Push log, newest last (drives the "Compare & pull request" banner and the activity feed). */
  pushes: { branch: string; actor: string; time: number }[]
}

export interface LineComment {
  path: string
  /** Line number in the new version of the file. */
  line: number
  body: string
}

export type ReviewState = 'approved' | 'changes_requested' | 'commented'

export type PrEvent =
  | { type: 'comment'; author: string; body: string; time: number }
  | { type: 'review'; author: string; state: ReviewState; body: string; comments: LineComment[]; time: number }
  | { type: 'commits'; author: string; hashes: Hash[]; time: number }
  | { type: 'closed' | 'reopened' | 'merged' | 'head-deleted'; author: string; time: number }

export type MergeMethod = 'merge' | 'squash' | 'rebase'

export interface PullRequest {
  /** Base repository, `owner/name`. */
  repo: string
  number: number
  title: string
  body: string
  author: string
  base: string
  head: { repo: string; branch: string }
  state: 'open' | 'closed' | 'merged'
  created: number
  merge?: { commit: Hash; method: MergeMethod; by: string; time: number }
  timeline: PrEvent[]
}

// ---- GitHub Actions ----

export type RunEvent = 'push' | 'pull_request' | 'workflow_dispatch'
/** `startup_failure`: the workflow file is invalid, so no job ran. */
export type RunConclusion = 'success' | 'failure' | 'skipped' | 'startup_failure'

export interface StepRun {
  name: string
  conclusion: 'success' | 'failure' | 'skipped'
  /** Deterministic duration. */
  seconds: number
  /** Log lines as the Actions UI shows them (secret values already masked as `***`). */
  log: OutputLine[]
}

export interface JobRun {
  /** Job id from the YAML (`test`). */
  id: string
  /** Display name (`name:` or the id). */
  name: string
  needs: string[]
  runsOn: string
  conclusion: 'success' | 'failure' | 'skipped'
  seconds: number
  steps: StepRun[]
}

/** A problem found in the workflow file, with its location when known (1-based). */
export interface WorkflowProblem {
  message: string
  line?: number
  col?: number
  /** Warnings (e.g. a hard-coded password) don't stop the run. */
  severity: 'error' | 'warning'
}

export interface WorkflowRun {
  /** Unique across the world; also the URL id (`/actions/runs/7`). */
  id: number
  /** Base repository the run belongs to, `owner/name`. */
  repo: string
  /** Per-repo run number (#1, #2, …). */
  number: number
  /** Path of the workflow file (`.github/workflows/ci.yml`). */
  workflow: string
  /** Workflow `name:` (or the file path when absent). */
  name: string
  event: RunEvent
  /** Branch that was pushed, or the PR's head branch. */
  branch: string
  /** Commit the run checked out. */
  commit: Hash
  /** Subject line of `commit`, as the run list shows it. */
  title: string
  actor: string
  /** Set for `pull_request` runs. */
  pr?: number
  created: number
  conclusion: RunConclusion
  /** Total duration in seconds. */
  seconds: number
  problems: WorkflowProblem[]
  jobs: JobRun[]
}

export interface GitHub {
  users: Record<string, GhUser>
  /** Keyed by `owner/name`. */
  repos: Record<string, GhRepo>
  pulls: PullRequest[]
  /** Workflow runs across all repos, oldest first. */
  runs: WorkflowRun[]
}

/** Something a teammate (bot) or GitHub did that the student should notice. */
export interface Notice {
  time: number
  actor: string
  text: string
  /** Where to look, e.g. `ada/weather-cleaner/pull/2`. */
  link?: string
}

// ---- Docker ----

/** One image layer: what an instruction changed. Metadata instructions (WORKDIR, CMD, ENV, …) have size 0. */
export interface Layer {
  /** Deterministic digest (`sha256:…`), derived from the cache key. */
  id: string
  /** The instruction as written, e.g. `RUN pip install --no-cache-dir -r requirements.txt` (base layers: `FROM python:3.11-slim`). */
  instruction: string
  /** Bytes added. */
  size: number
  /** Files written (absolute paths in the image); null = deleted. */
  files: Record<string, string | null>
  /** Python packages installed by this layer: name → version. */
  packages?: Record<string, string>
}

export interface ImageConfig {
  workdir: string
  env: Record<string, string>
  /** Exec form, e.g. ["python", "src/clean.py"]; null = none. */
  cmd: string[] | null
  entrypoint: string[] | null
  exposed: string[]
  /** `USER`: the user processes run as (absent = root). */
  user?: string
  /** `LABEL` key/value metadata. */
  labels?: Record<string, string>
}

export interface Image {
  /** `sha256:` + 64 hex; `docker images` shows the first 12 hex. */
  id: string
  /** References like `weather-cleaner:latest`, `ada/weather-cleaner:1.0`, `python:3.11-slim`. */
  tags: string[]
  /** Base image layers first. */
  layers: Layer[]
  config: ImageConfig
  created: number
  /** Total bytes (sum of the layers). */
  size: number
}

export interface Mount {
  kind: 'bind' | 'volume'
  /** Host path (bind) or volume name. */
  source: string
  /** Absolute path in the container. */
  target: string
  /** `:ro` mounts are never written back. */
  readOnly?: boolean
}

export interface Container {
  /** 64 hex; shown as the first 12. */
  id: string
  /** `--name`, or a generated `adjective_scientist`. */
  name: string
  /** Image id, and the reference as the user typed it. */
  image: string
  imageRef: string
  command: string[]
  status: 'created' | 'running' | 'exited'
  exitCode: number
  created: number
  /** When the main process last started (`Up 2 minutes`); set while running. */
  started?: number
  finished?: number
  logs: OutputLine[]
  mounts: Mount[]
  /** `-p 8000:8000` → { '8000/tcp': 8000 }. */
  ports: Record<string, number>
  autoRemove: boolean
  /** Compose project / service that created it. */
  compose?: { project: string; service: string }
  /** The container's own filesystem and Python packages (image + its writes), run as a machine. */
  fs: Machine
}

export interface Volume {
  name: string
  created: number
  /** Paths relative to the volume root. */
  files: Record<string, string>
}

export interface DockerEngine {
  /** Docker Desktop started, the daemon answers. */
  running: boolean
  /** Keyed by image id. */
  images: Record<string, Image>
  /** In creation order. */
  containers: Container[]
  volumes: Record<string, Volume>
  /** Build cache: cache key → layer. Survives `docker rmi` until `docker builder prune` / `system prune -a`. */
  cache: Record<string, Layer>
  /** Registry logins: registry host (`docker.io`) → username. */
  auths: Record<string, string>
  /** Registry host → the access token value used to log in (absent when a password was used), so push can check its scope. */
  authTokens?: Record<string, string>
  /** The most recent `docker build` (also failed ones), for the Dockerfile ↔ layers view. */
  lastBuild?: BuildRecord
}

export interface BuildStep {
  /** Stage name or index for multi-stage builds (`builder`, `0`). */
  stage: string
  instruction: string
  /** Dockerfile line (1-based). */
  line: number
  status: 'cached' | 'built' | 'failed' | 'skipped'
  seconds: number
  /** Bytes the resulting layer adds (0 for metadata). */
  size: number
}

export interface BuildRecord {
  time: number
  /** Build context directory (absolute) and the `-t` references. */
  context: string
  tags: string[]
  ok: boolean
  /** The resulting image id when ok. */
  image?: string
  /** Bytes sent as build context (shrinks with .dockerignore). */
  contextSize: number
  steps: BuildStep[]
  error?: string
}

// ---- Registry (a Docker Hub look-alike) ----

export interface AccessToken {
  /** Description, e.g. `github-actions-token`. */
  name: string
  /** `dckr_pat_…`; shown once when created. */
  value: string
  scope: 'read' | 'read-write' | 'read-write-delete'
  created: number
  lastUsed?: number
}

export interface HubUser {
  login: string
  password: string
  tokens: AccessToken[]
}

export interface HubTag {
  /** Manifest digest (`sha256:…`). */
  digest: string
  size: number
  pushed: number
  pusher: string
  /** The pushed image, so `docker pull` gets exactly it. */
  image: Image
}

export interface HubRepo {
  namespace: string
  name: string
  private: boolean
  description: string
  tags: Record<string, HubTag>
  pulls: number
}

export interface Registry {
  users: Record<string, HubUser>
  /** Keyed by `namespace/name`. */
  repos: Record<string, HubRepo>
}

export interface World {
  /** Seconds since the Unix epoch. Advances by a fixed step per command, so hashes and dates are deterministic. */
  clock: number
  /** Next commit sequence number. */
  seq: number
  machines: Record<string, Machine>
  github: GitHub
  registry: Registry
  /** Activity feed of things done by others, newest last. */
  notices: Notice[]
}

export type Tone = 'out' | 'err' | 'hint' | 'add' | 'del' | 'hunk' | 'meta' | 'ok' | 'muted'

export interface OutputLine {
  text: string
  tone?: Tone
}

/** What happened, for animations, mission goals and bots. The UI can also diff snapshots. */
export type SimEvent =
  | { type: 'command'; machine: string; command: string; exitCode: number }
  | { type: 'init'; repo: string }
  | { type: 'commit'; repo: string; hash: Hash; kind: 'normal' | 'amend' | 'merge' | 'revert' | 'cherry-pick' | 'rebase' }
  | { type: 'head-moved'; repo: string; from: Hash | null; to: Hash | null; reason: string }
  | { type: 'branch-created' | 'branch-deleted'; repo: string; name: string }
  | { type: 'staged' | 'unstaged'; repo: string; paths: string[] }
  | { type: 'conflict'; repo: string; paths: string[] }
  | { type: 'stash'; repo: string; action: 'push' | 'pop' | 'apply' | 'drop' }
  | { type: 'tag'; repo: string; name: string }
  | { type: 'file-written' | 'file-deleted'; machine: string; path: string }
  | { type: 'open-editor'; machine: string; path: string }
  | { type: 'clear'; machine: string }
  | { type: 'pushed'; repo: string; branch: string; from: Hash | null; to: Hash | null; actor: string }
  | { type: 'fetched'; machine: string; repo: string }
  | { type: 'gh'; action: string; repo: string; actor: string; pr?: number }
  /** A workflow run was triggered (and, in the simulation, finished immediately). */
  | { type: 'workflow-run'; repo: string; run: number; conclusion: RunConclusion }
  /** Docker engine activity on a machine, for the Docker view's animations and mission goals. */
  | { type: 'docker'; machine: string; action: 'build' | 'run' | 'stop' | 'rm' | 'rmi' | 'tag' | 'push' | 'pull' | 'login' | 'prune' | 'compose'; ref?: string; container?: string; ok: boolean }
  | { type: 'notice'; notice: Notice }

export interface CommandResult {
  world: World
  output: OutputLine[]
  events: SimEvent[]
  exitCode: number
}
