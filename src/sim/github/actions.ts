// What people do on github.com: create repos, add SSH keys, fork, open / review / merge / close pull requests,
// edit files in the browser, change settings. The UI and the scripted teammates (bots) both use these.
import { produce, type Draft } from 'immer'
import { resolveDispatch, triggerDispatch, triggerPullRequest, triggerPush } from '../ci/triggers'
import { mergeTrees } from '../git/merge'
import { makeCommit, mergeBase, reachable } from '../git/repo'
import type { BranchProtection, GhRepo, Hash, LineComment, MergeMethod, Notice, PullRequest, ReviewState, SimEvent, World } from '../types'
import { CLOCK_STEP } from '../util/time'
import { canWrite, findPr, fullName, graphOf, mergeBlockers, newGhRepo, prCommits } from './model'

export type GhAction =
  | { type: 'create-repo'; name: string; description?: string; private?: boolean; readme?: boolean }
  | { type: 'add-ssh-key'; title: string; key: string }
  | { type: 'fork'; repo: string }
  | { type: 'open-pr'; repo: string; base: string; head: { repo: string; branch: string }; title: string; body: string }
  | { type: 'comment'; repo: string; number: number; body: string }
  | { type: 'review'; repo: string; number: number; state: ReviewState; body: string; comments?: LineComment[] }
  | { type: 'merge-pr'; repo: string; number: number; method: MergeMethod }
  | { type: 'close-pr'; repo: string; number: number; comment?: string }
  | { type: 'reopen-pr'; repo: string; number: number }
  | { type: 'delete-branch'; repo: string; branch: string }
  | { type: 'protect-branch'; repo: string; branch: string; rules: BranchProtection | null }
  | { type: 'add-collaborator'; repo: string; login: string }
  | { type: 'set-secret'; repo: string; name: string; value: string }
  /** A commit made in the browser; `from` starts a new branch from another one. */
  | { type: 'edit-file'; repo: string; branch: string; path: string; content: string | null; message: string; from?: string }
  /** The "Run workflow" button of a workflow with `on: workflow_dispatch`. */
  | { type: 'run-workflow'; repo: string; workflow: string; branch: string }

export interface GhResult {
  world: World
  /** Set when GitHub refused (world unchanged). */
  error?: string
  events: SimEvent[]
  /** For actions that create something: e.g. the new PR number or repo name. */
  created?: string
}

class Refusal extends Error {}
const refuse = (message: string) => new Refusal(message)

/** A short human description of an action, for histories and the time machine. */
export function describeAction(actor: string, a: GhAction): string {
  switch (a.type) {
    case 'create-repo':
      return `${actor} created repository ${actor}/${a.name}`
    case 'add-ssh-key':
      return `${actor} added SSH key "${a.title}"`
    case 'fork':
      return `${actor} forked ${a.repo}`
    case 'open-pr':
      return `${actor} opened a pull request on ${a.repo}: ${a.title}`
    case 'comment':
      return `${actor} commented on ${a.repo}#${a.number}`
    case 'review':
      return `${actor} reviewed ${a.repo}#${a.number}: ${a.state.replace('_', ' ')}`
    case 'merge-pr':
      return `${actor} merged ${a.repo}#${a.number} (${a.method})`
    case 'close-pr':
      return `${actor} closed ${a.repo}#${a.number}`
    case 'reopen-pr':
      return `${actor} reopened ${a.repo}#${a.number}`
    case 'delete-branch':
      return `${actor} deleted branch ${a.branch} on ${a.repo}`
    case 'protect-branch':
      return `${actor} ${a.rules ? 'protected' : 'unprotected'} ${a.repo}:${a.branch}`
    case 'add-collaborator':
      return `${actor} added ${a.login} as collaborator on ${a.repo}`
    case 'set-secret':
      return `${actor} set secret ${a.name} on ${a.repo}`
    case 'edit-file':
      return `${actor} edited ${a.path} on ${a.repo}:${a.branch}`
    case 'run-workflow':
      return `${actor} ran workflow ${a.workflow} on ${a.repo}:${a.branch}`
  }
}

function repoOf(w: Draft<World>, full: string): Draft<GhRepo> {
  const r = w.github.repos[full]
  if (!r) throw refuse(`Repository ${full} not found.`)
  return r
}

function prOf(w: Draft<World>, repo: string, number: number): Draft<PullRequest> {
  const pr = findPr(w, repo, number) as Draft<PullRequest> | undefined
  if (!pr) throw refuse(`Pull request ${repo}#${number} not found.`)
  return pr
}

function requireWrite(repo: Draft<GhRepo>, actor: string) {
  if (!canWrite(repo as GhRepo, actor)) throw refuse(`You need write access to ${fullName(repo)} to do that.`)
}

function person(w: Draft<World>, login: string) {
  const u = w.github.users[login]
  return { name: u?.name ?? login, email: u?.email ?? `${login}@users.noreply.github.com` }
}

/** Copies the commits reachable from `tip` into `target` (forks and PRs share history). */
function copyCommits(target: Draft<GhRepo>, source: Draft<GhRepo>, tip: Hash) {
  for (const h of reachable(source, [tip])) if (!target.commits[h]) target.commits[h] = source.commits[h]
}

function addNotice(w: Draft<World>, n: Omit<Notice, 'time'>, events: SimEvent[]) {
  const notice = { ...n, time: w.clock }
  w.notices.push(notice)
  events.push({ type: 'notice', notice })
}

function mergePr(w: Draft<World>, actor: string, pr: Draft<PullRequest>, method: MergeMethod, events: SimEvent[]): Hash {
  const base = repoOf(w, pr.repo)
  const head = repoOf(w, pr.head.repo)
  const headTip = head.branches[pr.head.branch]
  copyCommits(base, head, headTip)
  const baseTip = base.branches[pr.base]
  const graph = graphOf(base)
  const mb = mergeBase(graph, baseTip, headTip)!
  const merged = mergeTrees(graph.commits[mb].tree, graph.commits[baseTip].tree, graph.commits[headTip].tree, { ours: pr.base, theirs: pr.head.branch })
  const prCommitList = prCommits(w, pr as PullRequest)
  let tip: Hash
  if (method === 'merge') {
    const c = makeCommit(w, {
      parents: [baseTip, headTip],
      tree: merged.index,
      message: `Merge pull request #${pr.number} from ${pr.head.repo.split('/')[0]}/${pr.head.branch}\n\n${pr.title}`,
      author: person(w, actor),
    })
    base.commits[c.hash] = c
    tip = c.hash
  } else if (method === 'squash') {
    const subjects = prCommitList.map((h) => `* ${graph.commits[h].message.split('\n')[0]}`).join('\n')
    const c = makeCommit(w, {
      parents: [baseTip],
      tree: merged.index,
      message: `${pr.title} (#${pr.number})\n\n${subjects}`,
      author: person(w, pr.author),
    })
    base.commits[c.hash] = c
    tip = c.hash
  } else {
    tip = baseTip
    for (const h of prCommitList) {
      const c = graph.commits[h]
      const parentTree = c.parents[0] ? graph.commits[c.parents[0]].tree : {}
      const tree = mergeTrees(parentTree, base.commits[tip].tree, c.tree, { ours: pr.base, theirs: pr.head.branch }).index
      const nc = makeCommit(w, { parents: [tip], tree, message: c.message, author: c.author, time: c.time })
      base.commits[nc.hash] = nc
      tip = nc.hash
    }
  }
  base.branches[pr.base] = tip
  base.pushes.push({ branch: pr.base, actor, time: w.clock })
  pr.state = 'merged'
  pr.merge = { commit: tip, method, by: actor, time: w.clock }
  pr.timeline.push({ type: 'merged', author: actor, time: w.clock })
  // Merging is a push to the base branch, so push workflows run on the result.
  triggerPush(w, pr.repo, pr.base, baseTip, tip, actor, events)
  return tip
}

export function applyGithub(world: World, actor: string, action: GhAction, notice?: Omit<Notice, 'time' | 'actor'>): GhResult {
  const events: SimEvent[] = []
  let created: string | undefined
  try {
    const next = produce(world, (w) => {
      w.clock += CLOCK_STEP
      const now = w.clock
      if (!w.github.users[actor]) throw refuse(`Unknown user ${actor}.`)
      switch (action.type) {
        case 'create-repo': {
          const name = action.name.trim()
          if (!/^[\w.-]+$/.test(name)) throw refuse('Repository names may only contain letters, digits, ".", "-" and "_".')
          const full = `${actor}/${name}`
          if (w.github.repos[full]) throw refuse(`The repository ${full} already exists on this account.`)
          const repo = newGhRepo(actor, name, { description: action.description ?? '', private: !!action.private })
          if (action.readme) {
            const c = makeCommit(w, {
              parents: [],
              tree: { 'README.md': `# ${name}\n${action.description ? `\n${action.description}\n` : ''}` },
              message: 'Initial commit',
              author: person(w, actor),
            })
            repo.commits[c.hash] = c
            repo.branches.main = c.hash
          }
          w.github.repos[full] = repo
          created = full
          break
        }
        case 'add-ssh-key': {
          const key = action.key.trim()
          if (!/^ssh-(ed25519|rsa) \S+/.test(key)) throw refuse('Key is invalid. You must supply a key in OpenSSH public key format (it starts with "ssh-ed25519").')
          if (/PRIVATE KEY/.test(key)) throw refuse('That is a private key! Never share it. Paste the contents of the .pub file instead.')
          for (const u of Object.values(w.github.users)) if (u.sshKeys.some((k) => k.key.trim() === key)) throw refuse('Key is already in use.')
          w.github.users[actor].sshKeys.push({ title: action.title || 'My laptop', key, added: now })
          break
        }
        case 'fork': {
          const src = repoOf(w, action.repo)
          const full = `${actor}/${src.name}`
          if (src.owner === actor) throw refuse('You cannot fork your own repository.')
          if (w.github.repos[full]) throw refuse(`You already have a repository called ${full}.`)
          w.github.repos[full] = newGhRepo(actor, src.name, {
            description: src.description,
            forkOf: action.repo,
            defaultBranch: src.defaultBranch,
            commits: { ...src.commits },
            branches: { ...src.branches },
            tags: { ...src.tags },
          }) as Draft<GhRepo>
          created = full
          break
        }
        case 'open-pr': {
          const base = repoOf(w, action.repo)
          const head = repoOf(w, action.head.repo)
          if (!base.branches[action.base]) throw refuse(`Base branch ${action.base} does not exist.`)
          const headTip = head.branches[action.head.branch]
          if (!headTip) throw refuse(`Branch ${action.head.branch} does not exist on ${action.head.repo}.`)
          if (action.head.repo !== action.repo && head.forkOf !== action.repo) throw refuse(`${action.head.repo} is not a fork of ${action.repo}.`)
          if (action.head.repo === action.repo && action.head.branch === action.base) throw refuse('Choose different branches: base and compare are the same.')
          if (!action.title.trim()) throw refuse('A pull request needs a title.')
          const dup = w.github.pulls.find(
            (p) => p.repo === action.repo && p.state === 'open' && p.head.repo === action.head.repo && p.head.branch === action.head.branch && p.base === action.base,
          )
          if (dup) throw refuse(`A pull request already exists for ${action.head.branch}: #${dup.number}.`)
          const number = w.github.pulls.filter((p) => p.repo === action.repo).length + 1
          const pr: PullRequest = {
            repo: action.repo,
            number,
            title: action.title.trim(),
            body: action.body,
            author: actor,
            base: action.base,
            head: { ...action.head },
            state: 'open',
            created: now,
            timeline: [],
          }
          const commits = prCommits(w, pr)
          if (!commits.length) throw refuse(`There isn't anything to compare: ${action.base} already contains everything on ${action.head.branch}.`)
          pr.timeline.push({ type: 'commits', author: actor, hashes: commits, time: now })
          copyCommits(base, head, headTip)
          w.github.pulls.push(pr)
          triggerPullRequest(w, w.github.pulls[w.github.pulls.length - 1], actor, events)
          created = String(number)
          break
        }
        case 'comment': {
          const pr = prOf(w, action.repo, action.number)
          if (!action.body.trim()) throw refuse('Write something first.')
          pr.timeline.push({ type: 'comment', author: actor, body: action.body, time: now })
          break
        }
        case 'review': {
          const pr = prOf(w, action.repo, action.number)
          if (pr.state !== 'open') throw refuse('You can only review open pull requests.')
          if (pr.author === actor && action.state !== 'commented') throw refuse("You can't approve or request changes on your own pull request.")
          if (action.state === 'changes_requested' && !action.body.trim() && !action.comments?.length) {
            throw refuse('Explain what should change: add a comment when requesting changes.')
          }
          pr.timeline.push({ type: 'review', author: actor, state: action.state, body: action.body, comments: action.comments ?? [], time: now })
          break
        }
        case 'merge-pr': {
          const pr = prOf(w, action.repo, action.number)
          requireWrite(repoOf(w, action.repo), actor)
          const blockers = mergeBlockers(w, pr as PullRequest)
          if (blockers.length) throw refuse(`Merging is blocked: ${blockers.join(' ')}`)
          mergePr(w, actor, pr, action.method, events)
          break
        }
        case 'close-pr': {
          const pr = prOf(w, action.repo, action.number)
          if (pr.state !== 'open') throw refuse('This pull request is not open.')
          if (pr.author !== actor) requireWrite(repoOf(w, action.repo), actor)
          if (action.comment?.trim()) pr.timeline.push({ type: 'comment', author: actor, body: action.comment, time: now })
          pr.state = 'closed'
          pr.timeline.push({ type: 'closed', author: actor, time: now })
          break
        }
        case 'reopen-pr': {
          const pr = prOf(w, action.repo, action.number)
          if (pr.state !== 'closed') throw refuse('Only closed pull requests can be reopened.')
          pr.state = 'open'
          pr.timeline.push({ type: 'reopened', author: actor, time: now })
          triggerPullRequest(w, pr, actor, events)
          break
        }
        case 'delete-branch': {
          const repo = repoOf(w, action.repo)
          requireWrite(repo, actor)
          if (action.branch === repo.defaultBranch) throw refuse("You can't delete the default branch.")
          if (!repo.branches[action.branch]) throw refuse(`Branch ${action.branch} does not exist.`)
          delete repo.branches[action.branch]
          for (const pr of w.github.pulls) {
            if (pr.head.repo === action.repo && pr.head.branch === action.branch) pr.timeline.push({ type: 'head-deleted', author: actor, time: now })
          }
          break
        }
        case 'protect-branch': {
          const repo = repoOf(w, action.repo)
          requireWrite(repo, actor)
          if (action.rules) repo.protection[action.branch] = { ...action.rules }
          else delete repo.protection[action.branch]
          break
        }
        case 'add-collaborator': {
          const repo = repoOf(w, action.repo)
          if (repo.owner !== actor) throw refuse('Only the owner can add collaborators.')
          if (!w.github.users[action.login]) throw refuse(`No GitHub user called ${action.login}.`)
          if (!repo.collaborators.includes(action.login) && action.login !== repo.owner) repo.collaborators.push(action.login)
          break
        }
        case 'set-secret': {
          const repo = repoOf(w, action.repo)
          requireWrite(repo, actor)
          if (!/^[A-Z_][A-Z0-9_]*$/.test(action.name)) throw refuse('Secret names may only contain uppercase letters, digits and underscores, and must not start with a digit.')
          if (!action.value) throw refuse('A secret needs a value.')
          repo.secrets[action.name] = { value: action.value, updated: now }
          break
        }
        case 'edit-file': {
          const repo = repoOf(w, action.repo)
          requireWrite(repo, actor)
          if (action.from && repo.branches[action.branch]) throw refuse(`Branch ${action.branch} already exists.`)
          if (action.from && !repo.branches[action.from]) throw refuse(`Branch ${action.from} does not exist.`)
          if (!action.from && repo.protection[action.branch]?.requirePullRequest)
            throw refuse(`Protected branch: changes must be made through a pull request (${action.branch} is protected).`)
          const tip = repo.branches[action.branch] ?? (action.from ? repo.branches[action.from] : undefined)
          const tree: Record<string, string> = { ...(tip ? repo.commits[tip].tree : {}) }
          if (action.content === null) delete tree[action.path]
          else tree[action.path] = action.content
          const c = makeCommit(w, { parents: tip ? [tip] : [], tree, message: action.message, author: person(w, actor) })
          repo.commits[c.hash] = c
          repo.branches[action.branch] = c.hash
          repo.pushes.push({ branch: action.branch, actor, time: now })
          events.push({ type: 'pushed', repo: action.repo, branch: action.branch, from: tip ?? null, to: c.hash, actor })
          triggerPush(w, action.repo, action.branch, tip ?? null, c.hash, actor, events)
          recordPrPush(w, action.repo, action.branch, actor, tip ?? null, c.hash, events)
          break
        }
        case 'run-workflow': {
          const repo = repoOf(w, action.repo)
          requireWrite(repo, actor)
          const tip = repo.branches[action.branch]
          if (!tip) throw refuse(`Branch ${action.branch} does not exist.`)
          const target = resolveDispatch(repo.commits[tip].tree, action.workflow)
          if ('error' in target) throw refuse(target.error)
          triggerDispatch(w, action.repo, target.path, action.branch, actor, events)
          break
        }
      }
      const pr = 'number' in action ? action.number : action.type === 'open-pr' && created ? Number(created) : undefined
      events.push({ type: 'gh', action: action.type, repo: 'repo' in action ? action.repo : created ?? actor, actor, pr })
      if (notice) addNotice(w, { ...notice, actor }, events)
    })
    return { world: next, events, created }
  } catch (e) {
    if (e instanceof Refusal) return { world, error: e.message, events: [] }
    throw e
  }
}

/** A push to a PR's head branch shows up in the PR's timeline. */
export function recordPrPush(w: Draft<World>, repo: string, branch: string, actor: string, from: Hash | null, to: Hash, events: SimEvent[]) {
  for (const pr of w.github.pulls) {
    if (pr.state !== 'open' || pr.head.repo !== repo || pr.head.branch !== branch) continue
    const ghRepo = w.github.repos[repo]
    const before = from ? reachable(ghRepo, [from]) : new Set<Hash>()
    const added = [...reachable(ghRepo, [to])].filter((h) => !before.has(h)).sort((a, b) => ghRepo.commits[a].seq - ghRepo.commits[b].seq)
    if (added.length) pr.timeline.push({ type: 'commits', author: actor, hashes: added, time: w.clock })
    const base = w.github.repos[pr.repo]
    if (base !== ghRepo) for (const h of reachable(ghRepo, [to])) if (!base.commits[h]) base.commits[h] = ghRepo.commits[h]
    // New commits on a PR's head branch re-run its pull_request workflows.
    if (added.length) triggerPullRequest(w, pr, actor, events)
  }
}
