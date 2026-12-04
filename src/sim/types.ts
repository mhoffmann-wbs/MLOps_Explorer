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
}

export interface World {
  /** Seconds since the Unix epoch. Advances by a fixed step per command, so hashes and dates are deterministic. */
  clock: number
  /** Next commit sequence number. */
  seq: number
  machines: Record<string, Machine>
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

export interface CommandResult {
  world: World
  output: OutputLine[]
  events: SimEvent[]
  exitCode: number
}
