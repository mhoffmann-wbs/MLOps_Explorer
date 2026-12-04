// Chapter 2, GitHub: SSH keys, publishing and cloning, working with a teammate, forks and pull requests.
import { produce } from 'immer'
import { diffLines, splitLines } from '../diff/lines'
import type { GhAction } from '../github/actions'
import { findPr, graphOf, parseRemoteUrl, prTips, sshUrl } from '../github/model'
import { publish, trustMachine, withUsers } from '../github/setup'
import { findRepo, isAncestor, reachable } from '../git/repo'
import { STARTER_FILES } from '../project/files'
import type { PullRequest, World } from '../types'
import { createMachine } from '../world'
import { botDoes, botSays } from './bots'
import { COMMITTED_BASE } from './chapter1'
import { goal, laptop, prepare, PROJECT_ROOT, projectRepo, ran } from './runner'
import type { Bot, Mission, MissionState } from './types'

const ADA_REPO = 'ada/weather-cleaner'
const KAI_REPO = 'kai/weather-cleaner'

// ---- start worlds ----

/** Laptop with the committed project and all GitHub users (no SSH key yet). */
function committedWithUsers(): World {
  return withUsers(prepare(laptop(), 'you', COMMITTED_BASE).world)
}

/** As above, plus an SSH key that is registered on Ada's GitHub account. */
export function connected(): World {
  const w = prepare(committedWithUsers(), 'you', ['ssh-keygen -t ed25519 -C "ada@example.com"']).world
  return trustMachine(w, 'you', 'ada')
}

/** Ada's project on GitHub (with Robin as collaborator), local main tracking origin/main. */
export function publishedProject(): World {
  const w = publish(connected(), 'you', PROJECT_ROOT, ADA_REPO, { collaborators: ['robin'] })
  return prepare(w, 'you', [`git remote add origin ${sshUrl(ADA_REPO)}`, 'git fetch origin', 'git branch -u origin/main']).world
}

const state = (world: World): MissionState => ({ world, history: [] })

// ---- helpers for goals and bots ----

const ghRepo = (s: MissionState, full: string) => s.world.github.repos[full]
const ghTree = (s: MissionState, full: string, branch: string) => ghRepo(s, full).commits[ghRepo(s, full).branches[branch]].tree
const pullsBy = (s: MissionState, repo: string, author: string) => s.world.github.pulls.filter((p) => p.repo === repo && p.author === author)
const pullOrigin = (repo: { remotes: Record<string, { url: string }> } | undefined, name = 'origin') => {
  const url = repo?.remotes[name]?.url
  const parsed = url ? parseRemoteUrl(url) : null
  return parsed && 'full' in parsed ? parsed.full : null
}
const hasMessage = (s: MissionState, full: string, branch: string, message: RegExp) => {
  const repo = ghRepo(s, full)
  const tip = repo?.branches[branch]
  return !!tip && [...reachable(repo, [tip])].some((h) => message.test(repo.commits[h].message))
}

/** The first line a PR adds (file and line number), for a reviewer's line comment. */
function firstAddedLine(world: World, pr: PullRequest): { path: string; line: number } {
  const graph = graphOf(world.github.repos[pr.repo], world.github.repos[pr.head.repo])
  const { base, head } = prTips(world, pr)
  const before = graph.commits[base!].tree
  const after = graph.commits[head!].tree
  for (const path of Object.keys(after).sort()) {
    if (before[path] === after[path]) continue
    let line = 0
    for (const op of diffLines(splitLines(before[path] ?? ''), splitLines(after[path]))) {
      if (op.type !== 'del') line++
      if (op.type === 'ins') return { path, line }
    }
  }
  return { path: Object.keys(after)[0], line: 1 }
}

// ---- 1. Keys to the castle ----

const keys: Mission = {
  id: 'github-1-keys',
  chapter: 'github',
  title: 'Keys to the castle',
  machine: 'you',
  student: 'ada',
  start: () => state(committedWithUsers()),
  goals: [
    goal('keypair', 'Generate an SSH key pair on your laptop', (s) => {
      const f = s.world.machines.you.files
      return !!f['/home/you/.ssh/id_ed25519'] && !!f['/home/you/.ssh/id_ed25519.pub']
    }),
    goal('registered', 'Add the public key to your GitHub account', (s) => {
      const pub = s.world.machines.you.files['/home/you/.ssh/id_ed25519.pub']?.trim()
      return !!pub && s.world.github.users.ada.sshKeys.some((k) => k.key.trim() === pub)
    }),
    goal('tested', 'Prove it works with ssh -T git@github.com', (s) => ran(s, /^\s*ssh -T git@github\.com/, { anyExit: true, output: /successfully authenticated/ })),
  ],
  solution: [
    'ls ~/.ssh',
    'ssh-keygen -t ed25519 -C "ada@example.com"',
    'ssh -T git@github.com',
    'cat ~/.ssh/id_ed25519.pub',
    { github: (s) => ({ type: 'add-ssh-key', title: 'My laptop', key: s.world.machines.you.files['/home/you/.ssh/id_ed25519.pub'] }) },
    'ssh -T git@github.com',
  ],
}

// ---- 2. Publish vs clone ----

const publishClone: Mission = {
  id: 'github-2-publish-clone',
  chapter: 'github',
  title: 'Publish vs clone',
  machine: 'you',
  student: 'ada',
  start: () =>
    state(
      produce(connected(), (w) => {
        w.machines.pi = createMachine({ id: 'pi', label: 'Weather-station Pi', user: 'pi', host: 'raspberrypi', globalConfig: {} })
      }),
    ),
  goals: [
    goal('created', 'Create an empty repository weather-cleaner on GitHub', (s) => !!ghRepo(s, ADA_REPO)),
    goal('linked', 'Connect your local repository to it as origin', (s) => pullOrigin(projectRepo(s)) === ADA_REPO),
    goal('pushed', 'Push main and set it to track origin/main', (s) => {
      const repo = projectRepo(s)
      return !!repo && ghRepo(s, ADA_REPO)?.branches.main === repo.branches.main && repo.config['branch.main.remote'] === 'origin'
    }),
    goal('cloned', 'Clone it onto the weather-station Pi', (s) => {
      const pi = s.world.machines.pi
      return Object.values(pi.repos).some((r) => pullOrigin(r) === ADA_REPO && !!r.branches.main)
    }),
  ],
  solution: [
    { github: { type: 'create-repo', name: 'weather-cleaner', description: 'Cleans weather-station readings' } },
    'git remote add origin git@github.com:ada/weather-cleaner.git',
    'git remote -v',
    'git push -u origin main',
    'git status',
    { machine: 'pi' },
    'git clone https://github.com/ada/weather-cleaner.git',
    'cd weather-cleaner',
    'ls',
    'git log --oneline',
  ],
}

// ---- 3. Team rhythm ----

const STATIONS = '\n## Stations\n\n- ST01: garden\n- ST02: roof (reports °F)\n- ST03: allotment\n'
const FORECAST_DOCS = '\n## Forecast\n\n```bash\npython src/forecast.py --station ST01\n```\n'

const robinPushes: Bot = {
  id: 'robin-pushes',
  // While you commit locally, Robin pushes a README change.
  when: (s) => {
    const repo = projectRepo(s)
    const local = repo?.branches.main
    const remote = ghRepo(s, ADA_REPO)?.branches.main
    return !!repo && !!local && !!remote && local !== remote && isAncestor(repo, remote, local)
  },
  act: (s) =>
    botDoes(
      s,
      'robin',
      {
        type: 'edit-file',
        repo: ADA_REPO,
        branch: 'main',
        path: 'README.md',
        content: ghTree(s, ADA_REPO, 'main')['README.md'] + STATIONS,
        message: 'docs: list the stations',
      },
      { text: 'Robin pushed 1 commit to main: "docs: list the stations"', link: `${ADA_REPO}/commits/main` },
    ),
}

const robinPulls: Bot = {
  id: 'robin-pulls',
  when: (s) => hasMessage(s, ADA_REPO, 'main', /^Merge branch 'main' of /) || (hasMessage(s, ADA_REPO, 'main', /^docs: list the stations/) && hasMessage(s, ADA_REPO, 'main', /forecast/i)),
  act: (s) => botSays(s, 'robin', 'Robin pulled your changes: "Nice, the README has both sections now!"'),
}

const teamRhythm: Mission = {
  id: 'github-3-team-rhythm',
  chapter: 'github',
  title: 'Team rhythm',
  machine: 'you',
  student: 'ada',
  start: () => state(publishedProject()),
  bots: [robinPushes, robinPulls],
  goals: [
    goal('rejected', 'Get a push rejected because Robin pushed first', (s) => ran(s, /^\s*git push/, { anyExit: true, output: /\[rejected\]/ })),
    goal('strategy', 'Choose how git pull combines diverged work (pull.rebase)', (s) => {
      const m = s.world.machines.you
      const repo = projectRepo(s)
      return ['pull.rebase', 'pull.ff'].some((k) => m.globalConfig[k] !== undefined || repo?.config[k] !== undefined)
    }),
    goal('resolved', "Resolve the conflict, keeping Robin's and your section", (s) => {
      const readme = s.world.machines.you.files[`${PROJECT_ROOT}/README.md`] ?? ''
      const repo = projectRepo(s)
      return !!repo && !repo.op && !repo.unmerged.length && readme.includes('## Stations') && /## Forecast/.test(readme) && !/^(<<<<<<<|>>>>>>>)/m.test(readme)
    }),
    goal('shared', 'Push the result so Robin can pull it', (s) => {
      const repo = projectRepo(s)
      return !!repo && ghRepo(s, ADA_REPO).branches.main === repo.branches.main && hasMessage(s, ADA_REPO, 'main', /^docs: list the stations/) && hasMessage(s, ADA_REPO, 'main', /forecast/i)
    }),
  ],
  solution: [
    'git status',
    { edit: 'README.md', content: (t) => t + FORECAST_DOCS },
    'git commit -am "docs: explain the forecast"',
    'git push',
    'git pull',
    'git config --global pull.rebase false',
    'git pull',
    { edit: 'README.md', content: (t) => t.replace(/<<<<<<< HEAD\n([\s\S]*?)=======\n([\s\S]*?)>>>>>>> .*\n/, '$2$1') },
    'git add README.md',
    'git commit',
    'git push',
    'git log --oneline --graph',
  ],
}

// ---- 4. Contributor ----

/** Kai's original project, built on a throwaway machine so its history is Kai's. */
function kaisProject(): World {
  let w = connected()
  w = produce(w, (d) => {
    d.machines.build = createMachine({
      id: 'build',
      label: 'build',
      user: 'kai',
      files: Object.fromEntries(Object.entries(STARTER_FILES).map(([p, c]) => [`weather-cleaner/${p}`, c])),
      cwd: 'weather-cleaner',
      globalConfig: { 'user.name': 'Kai Lindqvist', 'user.email': 'kai@example.com' },
    })
  })
  w = prepare(w, 'build', COMMITTED_BASE).world
  w = publish(w, 'build', '/home/kai/weather-cleaner', KAI_REPO, { description: 'Cleans and forecasts weather-station readings' })
  return produce(w, (d) => {
    delete d.machines.build
    // Ada starts in her home folder, without a copy of the project.
    const m = d.machines.you
    for (const p of Object.keys(m.files)) if (p.startsWith(`${PROJECT_ROOT}/`)) delete m.files[p]
    for (const p of Object.keys(m.dirs)) if (p.startsWith(PROJECT_ROOT)) delete m.dirs[p]
    delete m.repos[PROJECT_ROOT]
    m.cwd = m.home
  })
}

const kaiMergesFirst: Bot = {
  id: 'kai-merges-first',
  when: (s) => pullsBy(s, KAI_REPO, 'ada').length >= 1,
  act: (s) => {
    const pr = pullsBy(s, KAI_REPO, 'ada')[0]
    s = botDoes(s, 'kai', { type: 'review', repo: KAI_REPO, number: pr.number, state: 'approved', body: 'Thanks, this is a clear improvement!' })
    return botDoes(s, 'kai', { type: 'merge-pr', repo: KAI_REPO, number: pr.number, method: 'merge' }, {
      text: `Kai approved and merged your pull request #${pr.number}`,
      link: `${KAI_REPO}/pull/${pr.number}`,
    })
  },
}

const kaiRequestsChanges: Bot = {
  id: 'kai-requests-changes',
  when: (s) => pullsBy(s, KAI_REPO, 'ada').length >= 2,
  act: (s) => {
    const pr = pullsBy(s, KAI_REPO, 'ada')[1]
    const at = firstAddedLine(s.world, pr)
    return botDoes(
      s,
      'kai',
      {
        type: 'review',
        repo: KAI_REPO,
        number: pr.number,
        state: 'changes_requested',
        body: 'Nice idea! One thing before I merge.',
        comments: [{ ...at, body: 'Could you add a docstring that explains what this returns?' }],
      },
      { text: `Kai requested changes on your pull request #${pr.number}`, link: `${KAI_REPO}/pull/${pr.number}` },
    )
  },
}

const kaiMergesSecond: Bot = {
  id: 'kai-merges-second',
  // After changes were requested, a new push to the PR branch gets it approved and merged.
  when: (s) => {
    const pr = pullsBy(s, KAI_REPO, 'ada')[1]
    if (!pr || pr.state !== 'open') return false
    const reviewAt = pr.timeline.findIndex((e) => e.type === 'review' && e.state === 'changes_requested')
    return reviewAt !== -1 && pr.timeline.slice(reviewAt).some((e) => e.type === 'commits')
  },
  act: (s) => {
    const pr = pullsBy(s, KAI_REPO, 'ada')[1]
    s = botDoes(s, 'kai', { type: 'review', repo: KAI_REPO, number: pr.number, state: 'approved', body: 'Perfect, thank you!' })
    return botDoes(s, 'kai', { type: 'merge-pr', repo: KAI_REPO, number: pr.number, method: 'merge' }, {
      text: `Kai approved your update and merged pull request #${pr.number}`,
      link: `${KAI_REPO}/pull/${pr.number}`,
    })
  },
}

const SUMMARY_FN = `

def station_summary(df):
    return df.groupby("station_id")["temperature"].agg(["min", "mean", "max"])
`

const contributor: Mission = {
  id: 'github-4-contributor',
  chapter: 'github',
  title: 'Contributor',
  machine: 'you',
  student: 'ada',
  hats: ['kai'],
  start: () => state(kaisProject()),
  bots: [kaiMergesFirst, kaiRequestsChanges, kaiMergesSecond],
  goals: [
    goal('fork', "Fork Kai's weather-cleaner", (s) => ghRepo(s, ADA_REPO)?.forkOf === KAI_REPO),
    goal('clone', 'Clone your fork to your laptop', (s) => Object.values(s.world.machines.you.repos).some((r) => pullOrigin(r) === ADA_REPO)),
    goal('two-prs', 'Open two pull requests, each from its own branch', (s) => new Set(pullsBy(s, KAI_REPO, 'ada').map((p) => p.head.branch)).size >= 2),
    goal('review', "Address Kai's review by pushing to the same branch", (s) => pullsBy(s, KAI_REPO, 'ada')[1]?.state === 'merged'),
    goal('sync', "Bring Kai's merged main into your local main (via an upstream remote)", (s) => {
      const repo = findRepo(s.world.machines.you, `${s.world.machines.you.home}/weather-cleaner`)
      const kaiMain = ghRepo(s, KAI_REPO).branches.main
      return !!repo?.branches.main && pullsBy(s, KAI_REPO, 'ada').some((p) => p.state === 'merged') && reachable(repo, [repo.branches.main]).has(kaiMain)
    }),
  ],
  solution: [
    { github: { type: 'fork', repo: KAI_REPO } },
    'git clone git@github.com:ada/weather-cleaner.git',
    'cd weather-cleaner',
    'git switch -c docs/usage',
    { edit: 'README.md', content: (t) => t + '\n## Output\n\nThe cleaned file has one row per station and time, in °C.\n' },
    'git commit -am "docs: describe the output file"',
    'git push -u origin docs/usage',
    { github: { type: 'open-pr', repo: KAI_REPO, base: 'main', head: { repo: ADA_REPO, branch: 'docs/usage' }, title: 'Describe the output file', body: 'Adds a short section on what the cleaned CSV contains.' } },
    'git switch main',
    'git switch -c feature/station-summary',
    { edit: 'src/clean.py', content: (t) => t.replace('\n\ndef main():', SUMMARY_FN + '\n\ndef main():') },
    'git commit -am "feat: add a per-station summary"',
    'git push -u origin feature/station-summary',
    { github: { type: 'open-pr', repo: KAI_REPO, base: 'main', head: { repo: ADA_REPO, branch: 'feature/station-summary' }, title: 'Add a per-station summary', body: 'Min, mean and max temperature per station.' } },
    { edit: 'src/clean.py', content: (t) => t.replace('def station_summary(df):\n', 'def station_summary(df):\n    """Return min, mean and max temperature for each station."""\n') },
    'git commit -am "docs: explain station_summary"',
    'git push',
    'git switch main',
    'git remote add upstream git@github.com:kai/weather-cleaner.git',
    'git pull upstream main',
    'git log --oneline --graph',
  ],
}

// ---- 5. Maintainer ----

const STATIONS_SECTION_ALT = '\n## Weather stations\n\nWe have three stations: ST01 (garden), ST02 (roof) and ST03 (allotment).\n'
const NOOR_SUMMARY = `

def summarise(df):
    print("summarising", len(df), "rows")
    return df.groupby("station_id")["temperature"].mean()
`
const NOOR_SUMMARY_FIXED = `

def summarise(df):
    """Return the mean temperature for each station."""
    return df.groupby("station_id")["temperature"].mean()
`

function noorOpensPrs(world: World): World {
  let s = state(world)
  const tree = ghTree(s, ADA_REPO, 'main')
  const readme = tree['README.md']
  const clean = tree['src/clean.py']
  const steps: GhAction[] = [
    { type: 'fork', repo: ADA_REPO },
    { type: 'edit-file', repo: 'noor/weather-cleaner', branch: 'docs/stations', from: 'main', path: 'README.md', content: readme + STATIONS, message: 'docs: list the stations' },
    { type: 'open-pr', repo: ADA_REPO, base: 'main', head: { repo: 'noor/weather-cleaner', branch: 'docs/stations' }, title: 'Document the weather stations', body: 'Adds a list of our three stations to the README.' },
    { type: 'edit-file', repo: 'noor/weather-cleaner', branch: 'feature/summary', from: 'main', path: 'src/clean.py', content: clean.replace('\n\ndef main():', NOOR_SUMMARY + '\n\ndef main():'), message: 'feat: add summarise()' },
    { type: 'open-pr', repo: ADA_REPO, base: 'main', head: { repo: 'noor/weather-cleaner', branch: 'feature/summary' }, title: 'Add a summary function', body: 'Mean temperature per station, handy for the forecast.' },
    { type: 'edit-file', repo: 'noor/weather-cleaner', branch: 'docs/weather-stations', from: 'main', path: 'README.md', content: readme + STATIONS_SECTION_ALT, message: 'docs: describe the stations' },
    { type: 'open-pr', repo: ADA_REPO, base: 'main', head: { repo: 'noor/weather-cleaner', branch: 'docs/weather-stations' }, title: 'Describe the stations in the README', body: 'I noticed the stations are not documented yet.' },
  ]
  for (const a of steps) s = botDoes(s, 'noor', a)
  return produce(s.world, (w) => {
    w.notices = []
  })
}

const noorFixes: Bot = {
  id: 'noor-fixes',
  when: (s) => {
    const pr = findPr(s.world, ADA_REPO, 2)
    return !!pr && pr.state === 'open' && pr.timeline.some((e) => e.type === 'review' && e.author === 'ada' && e.state === 'changes_requested')
  },
  act: (s) => {
    const repo = ghRepo(s, 'noor/weather-cleaner')
    const clean = repo.commits[repo.branches['feature/summary']].tree['src/clean.py']
    s = botDoes(s, 'noor', {
      type: 'edit-file',
      repo: 'noor/weather-cleaner',
      branch: 'feature/summary',
      path: 'src/clean.py',
      content: clean.replace(NOOR_SUMMARY, NOOR_SUMMARY_FIXED),
      message: 'fix: add a docstring and drop the debug print',
    })
    return botDoes(s, 'noor', { type: 'comment', repo: ADA_REPO, number: 2, body: 'Good catch, fixed! Thanks for the review.' }, {
      text: 'Noor pushed a fix to pull request #2',
      link: `${ADA_REPO}/pull/2`,
    })
  },
}

const prState = (s: MissionState, n: number) => findPr(s.world, ADA_REPO, n)

const maintainer: Mission = {
  id: 'github-5-maintainer',
  chapter: 'github',
  title: 'Maintainer',
  machine: 'you',
  student: 'ada',
  hats: ['noor'],
  start: () => state(noorOpensPrs(publishedProject())),
  bots: [noorFixes],
  goals: [
    goal('merge', 'Review and merge a good pull request', (s) => s.world.github.pulls.some((p) => p.repo === ADA_REPO && p.state === 'merged' && p.merge?.by === 'ada')),
    goal('request', 'Request changes with a comment on a specific line', (s) =>
      s.world.github.pulls.some((p) => p.repo === ADA_REPO && p.timeline.some((e) => e.type === 'review' && e.author === 'ada' && e.state === 'changes_requested' && e.comments.length > 0)),
    ),
    goal('close', 'Close the duplicate pull request with a friendly explanation', (s) => {
      const closed = s.world.github.pulls.filter((p) => p.repo === ADA_REPO && p.state === 'closed')
      return closed.some((p) => p.timeline.some((e) => e.type === 'comment' && e.author === 'ada'))
    }),
    goal('fixed', "Merge Noor's pull request once she has fixed it", (s) => prState(s, 2)?.state === 'merged'),
    goal('sync', 'Pull the merged changes into your local main', (s) => {
      const repo = projectRepo(s)
      return !!repo && repo.branches.main === ghRepo(s, ADA_REPO).branches.main && s.world.github.pulls.some((p) => p.repo === ADA_REPO && p.state === 'merged')
    }),
  ],
  solution: [
    { github: (s) => ({ type: 'review', repo: ADA_REPO, number: 2, state: 'changes_requested', body: 'Thanks! Two small things before we merge.', comments: [{ ...firstAddedLine(s.world, prState(s, 2)!), body: 'Please add a docstring, and remove the debug print: we log, we don\'t print.' }] }) },
    { github: { type: 'review', repo: ADA_REPO, number: 1, state: 'approved', body: 'Looks great, thanks!' } },
    { github: { type: 'merge-pr', repo: ADA_REPO, number: 1, method: 'merge' } },
    { github: { type: 'close-pr', repo: ADA_REPO, number: 3, comment: 'Thanks Noor! This duplicates #1, which I just merged, so I am closing this one.' } },
    { github: { type: 'review', repo: ADA_REPO, number: 2, state: 'approved', body: 'Perfect, thank you!' } },
    { github: { type: 'merge-pr', repo: ADA_REPO, number: 2, method: 'merge' } },
    'git pull',
    'git log --oneline --graph',
  ],
}

export const CHAPTER2: Mission[] = [keys, publishClone, teamRhythm, contributor, maintainer]
