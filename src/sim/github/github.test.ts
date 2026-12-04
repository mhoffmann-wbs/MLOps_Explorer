import { describe, expect, it } from 'vitest'
import { findPr, mergeBlockers } from './model'
import { applyGithub, type GhAction } from './actions'
import { publish, trustMachine, withUsers } from './setup'
import { Session, starterSession } from '../testkit'
import { createMachine } from '../world'
import { produce } from 'immer'

/** Ada's laptop with a committed project, an SSH key registered on GitHub, and all users. */
function connected(): Session {
  const s = starterSession()
  s.ok('git init && echo ".env" > .gitignore && git add . && git commit -m "chore: initial commit"')
  s.ok('ssh-keygen -t ed25519 -C "ada@example.com"')
  s.world = trustMachine(withUsers(s.world), 'you', 'ada')
  return s
}

function gh(s: Session, actor: string, action: GhAction) {
  const r = applyGithub(s.world, actor, action)
  if (r.error) throw new Error(r.error)
  s.world = r.world
  return r
}

/** Ada's project published as ada/weather-cleaner and tracked by local main. */
function published(): Session {
  const s = connected()
  gh(s, 'ada', { type: 'create-repo', name: 'weather-cleaner' })
  s.ok('git remote add origin git@github.com:ada/weather-cleaner.git')
  s.ok('git push -u origin main')
  return s
}

describe('ssh', () => {
  it('generates a key, fails without it on GitHub, succeeds after adding it', () => {
    const s = starterSession()
    s.world = withUsers(s.world)
    expect(s.ok('ssh-keygen -t ed25519 -C "ada@example.com"')).toContain('Your public key has been saved in /home/you/.ssh/id_ed25519.pub')
    expect(s.fails('ssh-keygen -t ed25519')).toContain('already exists')
    const out = s.fails('ssh -T git@github.com')
    expect(out).toContain("Warning: Permanently added 'github.com'")
    expect(out).toContain('git@github.com: Permission denied (publickey).')
    const pub = s.ok('cat ~/.ssh/id_ed25519.pub')
    expect(pub).toMatch(/^ssh-ed25519 \S+ ada@example\.com$/)
    gh(s, 'ada', { type: 'add-ssh-key', title: 'Laptop', key: pub })
    expect(s.run('ssh -T git@github.com')).toBe("Hi ada! You've successfully authenticated, but GitHub does not provide shell access.")
    expect(s.last!.exitCode).toBe(1)
  })

  it('refuses a private key pasted into GitHub', () => {
    const s = starterSession()
    s.world = withUsers(s.world)
    s.ok('ssh-keygen')
    const r = applyGithub(s.world, 'ada', { type: 'add-ssh-key', title: 'oops', key: s.ok('cat ~/.ssh/id_ed25519') })
    expect(r.error).toMatch(/OpenSSH public key format|private key/)
  })
})

describe('publishing and cloning', () => {
  it('pushes to an empty GitHub repo with -u and reports tracking', () => {
    const s = connected()
    gh(s, 'ada', { type: 'create-repo', name: 'weather-cleaner' })
    s.ok('git remote add origin git@github.com:ada/weather-cleaner.git')
    expect(s.ok('git remote -v')).toBe('origin\tgit@github.com:ada/weather-cleaner.git (fetch)\norigin\tgit@github.com:ada/weather-cleaner.git (push)')
    expect(s.fails('git push')).toContain('git push --set-upstream origin main')
    const out = s.ok('git push -u origin main')
    expect(out).toContain('To github.com:ada/weather-cleaner.git')
    expect(out).toContain(' * [new branch]      main -> main')
    expect(out).toContain("branch 'main' set up to track 'origin/main'.")
    expect(s.world.github.repos['ada/weather-cleaner'].branches.main).toBe(s.repo.branches.main)
    expect(s.ok('git status')).toContain("Your branch is up to date with 'origin/main'.")
    s.ok('echo "x" >> README.md && git commit -am "docs: x"')
    expect(s.ok('git status')).toContain("Your branch is ahead of 'origin/main' by 1 commit.")
    expect(s.ok('git push')).toMatch(/ {3}[0-9a-f]{7}\.\.[0-9a-f]{7} {2}main -> main/)
    expect(s.ok('git push')).toBe('Everything up-to-date')
  })

  it('refuses https pushes (password auth) but clones public repos over https', () => {
    const s = published()
    s.ok('git remote set-url origin https://github.com/ada/weather-cleaner.git')
    s.ok('echo "y" >> README.md && git commit -am "docs: y"')
    expect(s.fails('git push')).toContain('Support for password authentication was removed')
    s.ok('cd ~')
    expect(s.ok('git clone https://github.com/ada/weather-cleaner.git copy')).toMatch(/^Cloning into 'copy'\.\.\./)
    s.ok('cd copy')
    expect(s.file('README.md')).toBeDefined()
    expect(s.ok('git branch -a')).toBe('* main\n  remotes/origin/main')
    expect(s.fails('cd ~ && git clone https://github.com/ada/weather-cleaner.git copy')).toContain("destination path 'copy' already exists")
  })

  it('cannot read a repository that does not exist', () => {
    const s = connected()
    s.ok('cd ~')
    expect(s.fails('git clone git@github.com:ada/nope.git')).toContain('ERROR: Repository not found.')
  })
})

describe('working with a teammate', () => {
  /** Robin has a clone on a second machine and pushes access. */
  function team() {
    const s = published()
    gh(s, 'ada', { type: 'add-collaborator', repo: 'ada/weather-cleaner', login: 'robin' })
    s.world = produce(s.world, (w) => {
      w.machines.robin = createMachine({ id: 'robin', label: "Robin's laptop", user: 'robin', globalConfig: { 'user.name': 'Robin Okafor', 'user.email': 'robin@example.com' } })
    })
    const r = new Session(s.world, 'robin')
    r.ok('ssh-keygen -C robin@example.com')
    r.world = trustMachine(r.world, 'robin', 'robin')
    r.ok('git clone git@github.com:ada/weather-cleaner.git')
    r.ok('cd weather-cleaner')
    return { s, r, sync: (from: Session, to: Session) => (to.world = from.world) }
  }

  it('rejects a push when the remote has new work, then pulls with a chosen strategy', () => {
    const { s, r, sync } = team()
    r.ok('echo "## Stations" >> README.md && git commit -am "docs: list stations" && git push')
    sync(r, s)
    s.ok('echo "## Forecast" >> README.md && git commit -am "docs: explain forecast"')
    const rejected = s.fails('git push')
    expect(rejected).toContain(' ! [rejected]        main -> main (fetch first)')
    expect(rejected).toContain("hint: 'git pull' before pushing again.")
    const divergent = s.fails('git pull')
    expect(divergent).toContain('hint: You have divergent branches and need to specify how to reconcile them.')
    expect(divergent).toContain('fatal: Need to specify how to reconcile divergent branches.')
    // The fetch part of the pull still happened.
    expect(s.ok('git status')).toContain("Your branch and 'origin/main' have diverged")
    s.ok('git config --global pull.rebase false')
    expect(s.fails('git pull')).toContain('CONFLICT (content): Merge conflict in README.md')
    expect(s.file('README.md')).toMatch(/<<<<<<< HEAD\n## Forecast\n=======\n## Stations\n>>>>>>> [0-9a-f]{40}\n/)
    s.edit('README.md', s.file('README.md')!.replace(/<<<<<<< HEAD\n|=======\n|>>>>>>> .*\n/g, ''))
    s.ok('git add README.md && git commit')
    expect(s.repo.commits[s.repo.branches.main].message).toBe("Merge branch 'main' of github.com:ada/weather-cleaner")
    expect(s.ok('git push')).toContain('main -> main')
    sync(s, r)
    expect(r.ok('git pull')).toContain('Fast-forward')
  })

  it('rebases on pull when asked', () => {
    const { s, r, sync } = team()
    r.ok('echo "robin" >> requirements.txt && git commit -am "chore: robin" && git push')
    sync(r, s)
    s.ok('echo "ada" >> README.md && git commit -am "docs: ada"')
    expect(s.ok('git pull --rebase')).toContain('Successfully rebased and updated refs/heads/main.')
    expect(s.ok('git log --oneline').split('\n')).toHaveLength(3)
  })

  it('rejects pushes to a protected branch', () => {
    const s = published()
    gh(s, 'ada', { type: 'protect-branch', repo: 'ada/weather-cleaner', branch: 'main', rules: { requirePullRequest: true, requiredApprovals: 0, requireChecks: false } })
    s.ok('echo "z" >> README.md && git commit -am "docs: z"')
    const out = s.fails('git push')
    expect(out).toContain('remote: error: GH006: Protected branch update failed for refs/heads/main.')
    expect(out).toContain('(protected branch hook declined)')
  })
})

describe('editing files on github.com', () => {
  it('refuses direct commits to a protected branch but allows a new branch', () => {
    const s = published()
    gh(s, 'ada', { type: 'protect-branch', repo: 'ada/weather-cleaner', branch: 'main', rules: { requirePullRequest: true, requiredApprovals: 0, requireChecks: false } })
    const edit = { type: 'edit-file' as const, repo: 'ada/weather-cleaner', path: 'README.md', content: 'hi\n', message: 'Update README.md' }
    expect(applyGithub(s.world, 'ada', { ...edit, branch: 'main' }).error).toContain('pull request')
    expect(applyGithub(s.world, 'ada', { ...edit, branch: 'ada-patch-1', from: 'main' }).error).toBeUndefined()
  })

  it('refuses users without write access', () => {
    const s = published()
    expect(applyGithub(s.world, 'kai', { type: 'edit-file', repo: 'ada/weather-cleaner', branch: 'main', path: 'a.txt', content: 'x', message: 'm' }).error).toContain('write access')
  })
})

describe('forks and pull requests', () => {
  /** Kai owns kai/weather-cleaner; Ada forked it and cloned her fork. */
  function forked(): Session {
    let s = connected()
    s.world = publish(s.world, 'you', '/home/you/weather-cleaner', 'kai/weather-cleaner')
    s.ok('cd ~ && rm -rf weather-cleaner')
    gh(s, 'ada', { type: 'fork', repo: 'kai/weather-cleaner' })
    s.ok('git clone git@github.com:ada/weather-cleaner.git')
    s.ok('cd weather-cleaner')
    return s
  }

  it('opens a PR from a fork, gets changes requested, updates it, and is merged', () => {
    const s = forked()
    s.ok('git switch -c docs/readme-usage')
    s.ok('echo "Usage: see below." >> README.md && git commit -am "docs: add usage note"')
    const out = s.ok('git push -u origin docs/readme-usage')
    expect(out).toContain("remote: Create a pull request for 'docs/readme-usage' on GitHub by visiting:")
    const opened = gh(s, 'ada', {
      type: 'open-pr',
      repo: 'kai/weather-cleaner',
      base: 'main',
      head: { repo: 'ada/weather-cleaner', branch: 'docs/readme-usage' },
      title: 'Add a usage note',
      body: 'Explains how to run the cleaner.',
    })
    expect(opened.created).toBe('1')
    gh(s, 'kai', { type: 'review', repo: 'kai/weather-cleaner', number: 1, state: 'changes_requested', body: 'Nearly!', comments: [{ path: 'README.md', line: 20, body: 'Mention the --output flag.' }] })
    expect(mergeBlockers(s.world, findPr(s.world, 'kai/weather-cleaner', 1)!)).toContain('Changes were requested by a reviewer.')
    s.ok('echo "Use --output to choose the file." >> README.md && git commit -am "docs: mention --output" && git push')
    const pr = findPr(s.world, 'kai/weather-cleaner', 1)!
    expect(pr.timeline.filter((e) => e.type === 'commits')).toHaveLength(2)
    gh(s, 'kai', { type: 'review', repo: 'kai/weather-cleaner', number: 1, state: 'approved', body: 'Thanks!' })
    gh(s, 'kai', { type: 'merge-pr', repo: 'kai/weather-cleaner', number: 1, method: 'merge' })
    const kaiMain = s.world.github.repos['kai/weather-cleaner'].branches.main
    expect(s.world.github.repos['kai/weather-cleaner'].commits[kaiMain].message).toBe('Merge pull request #1 from ada/docs/readme-usage\n\nAdd a usage note')
    // Sync the fork's clone with upstream.
    s.ok('git switch main')
    s.ok('git remote add upstream git@github.com:kai/weather-cleaner.git')
    expect(s.ok('git pull upstream main')).toContain('Fast-forward')
    expect(s.repo.branches.main).toBe(kaiMain)
  })

  it('only lets people with write access merge, and refuses empty PRs', () => {
    const s = forked()
    s.ok('git switch -c idea && echo "i" >> README.md && git commit -am "docs: idea" && git push -u origin idea')
    gh(s, 'ada', { type: 'open-pr', repo: 'kai/weather-cleaner', base: 'main', head: { repo: 'ada/weather-cleaner', branch: 'idea' }, title: 'Idea', body: '' })
    expect(applyGithub(s.world, 'ada', { type: 'merge-pr', repo: 'kai/weather-cleaner', number: 1, method: 'merge' }).error).toMatch(/write access/)
    s.ok('git switch main && git switch -c empty && git push -u origin empty')
    expect(
      applyGithub(s.world, 'ada', { type: 'open-pr', repo: 'kai/weather-cleaner', base: 'main', head: { repo: 'ada/weather-cleaner', branch: 'empty' }, title: 'Empty', body: '' }).error,
    ).toMatch(/isn't anything to compare/)
  })

  it('squash-merges into a single commit', () => {
    const s = published()
    s.ok('git switch -c feat && echo a >> README.md && git commit -am "docs: a" && echo b >> README.md && git commit -am "docs: b" && git push -u origin feat')
    gh(s, 'ada', { type: 'open-pr', repo: 'ada/weather-cleaner', base: 'main', head: { repo: 'ada/weather-cleaner', branch: 'feat' }, title: 'Docs a and b', body: '' })
    gh(s, 'ada', { type: 'merge-pr', repo: 'ada/weather-cleaner', number: 1, method: 'squash' })
    const repo = s.world.github.repos['ada/weather-cleaner']
    const tip = repo.commits[repo.branches.main]
    expect(tip.message).toBe('Docs a and b (#1)\n\n* docs: a\n* docs: b')
    expect(tip.parents).toHaveLength(1)
    s.ok('git switch main')
    expect(s.ok('git pull')).toContain('Fast-forward')
  })
})

describe('git branch -vv and git remote show', () => {
  it('shows upstream tracking in -vv only', () => {
    const s = published()
    s.ok('git switch -c feature')
    s.ok('echo "x" >> README.md && git commit -am "docs: x"')
    s.ok('git switch main')
    const v = s.ok('git branch -v')
    expect(v).not.toContain('[')
    const vv = s.ok('git branch -vv')
    expect(vv).toMatch(/^\* main {4}[0-9a-f]{7} \[origin\/main\] chore: initial commit$/m)
    expect(vv).toMatch(/^ {2}feature [0-9a-f]{7} docs: x$/m)
    s.ok('git commit --allow-empty -m "chore: empty"')
    expect(s.ok('git branch -vv')).toMatch(/\[origin\/main: ahead 1\]/)
    s.ok('git branch --set-upstream-to=origin/main feature')
    expect(s.ok('git branch -vv')).toMatch(/feature [0-9a-f]{7} \[origin\/main: ahead 1\] docs: x/)
  })

  it('reports gone upstreams and behind counts', () => {
    const s = published()
    gh(s, 'ada', { type: 'create-repo', name: 'x' })
    s.ok('git push origin main:old')
    s.ok('git branch --set-upstream-to=origin/old main')
    s.world = produce(s.world, (w) => {
      delete w.github.repos['ada/weather-cleaner'].branches.old
    })
    s.ok('git fetch --prune')
    expect(s.ok('git branch -vv')).toContain('[origin/old: gone]')
  })

  it('git remote show origin', () => {
    const s = published()
    s.ok('git switch -c feature && git push -u origin feature')
    s.ok('git switch main')
    s.ok('echo "y" >> README.md && git commit -am "docs: y"')
    const out = s.ok('git remote show origin')
    expect(out).toContain('* remote origin\n  Fetch URL: git@github.com:ada/weather-cleaner.git\n  Push  URL: git@github.com:ada/weather-cleaner.git\n  HEAD branch: main\n  Remote branches:')
    expect(out).toContain('    feature tracked\n    main    tracked')
    expect(out).toContain("  Local branches configured for 'git pull':\n    feature merges with remote feature\n    main    merges with remote main")
    expect(out).toContain("  Local refs configured for 'git push':\n    feature pushes to feature (up to date)\n    main    pushes to main    (fast-forwardable)")
    expect(s.fails('git remote show nope')).toContain("'nope' does not appear to be a git repository")
  })
})
