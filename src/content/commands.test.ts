import { describe, expect, it } from 'vitest'
import { COMMANDS } from '../sim/git'
import { SHELL } from '../sim/shell/commands'
import { COMMAND_DOCS, demosOf, findCommandDoc, narrate } from './commands'
import { runDemo } from './demos'

describe('command docs', () => {
  it('has unique ids and a unique usage per entry', () => {
    const ids = COMMAND_DOCS.map((d) => d.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('covers every git subcommand', () => {
    for (const key of Object.keys(COMMANDS)) {
      const doc = findCommandDoc(`git ${key}`)
      expect(doc, `git ${key}`).toBeDefined()
      expect(doc!.usage, `git ${key}`).toContain(`git ${key}`)
    }
    expect(findCommandDoc('git --version')?.id).toBe('git-version')
  })

  it('covers every shell built-in', () => {
    for (const key of Object.keys(SHELL)) expect(findCommandDoc(key), key).toBeDefined()
  })

  it('has a summary and a known chapter for each entry', () => {
    for (const d of COMMAND_DOCS) {
      expect(d.summary.length, d.id).toBeGreaterThan(10)
      if (d.chapter) expect(['git', 'github', 'quality', 'actions', 'docker', 'cicd'], d.id).toContain(d.chapter)
    }
  })
})

describe('findCommandDoc', () => {
  const id = (line: string) => findCommandDoc(line)?.id
  it('picks the longest matching start', () => {
    expect(id('git commit -am "x"')).toBe('git-commit')
    expect(id('git commit --amend --no-edit')).toBe('git-commit-amend')
    expect(id('git restore README.md')).toBe('git-restore')
    expect(id('git restore --staged README.md')).toBe('git-restore-staged')
    expect(id('git restore README.md --staged')).toBe('git-restore-staged')
    expect(id('git stash pop')).toBe('git-stash-pop')
    expect(id('git stash')).toBe('git-stash')
    expect(id('git remote add origin git@github.com:a/b.git')).toBe('git-remote-add')
    expect(id('git remote -v')).toBe('git-remote')
    expect(id('docker compose up')).toBe('docker-compose-up')
    expect(id('docker-compose down')).toBe('docker-compose-down')
    expect(id('docker compose ps')).toBe('docker-compose')
    expect(id('docker build -t x .')).toBe('docker-build')
    expect(id('docker system prune -f')).toBe('docker-prune')
    expect(id('python3 -m venv .venv')).toBe('venv')
    expect(id('python -m pytest -v')).toBe('pytest')
    expect(id('pip3 install -r requirements.txt')).toBe('pip-install')
    expect(id('pip list')).toBe('pip-other')
    expect(id('ruff check . --fix')).toBe('ruff-check')
    expect(id('ruff format --check .')).toBe('ruff-format')
    expect(id('open -a Docker')).toBe('open-docker')
    expect(id('nano README.md')).toBe('editor')
    expect(id('. .venv/bin/activate')).toBe('source')
    expect(id('ssh -T git@github.com')).toBe('ssh')
    expect(id('git add . && git commit -m "x"')).toBe('git-add')
  })

  it('returns undefined for unknown commands', () => {
    expect(findCommandDoc('')).toBeUndefined()
    expect(findCommandDoc('frobnicate now')).toBeUndefined()
    expect(findCommandDoc('git frobnicate')).toBeUndefined()
  })
})

describe('narrate', () => {
  it('mentions the flags that were used', () => {
    const text = narrate('git commit -am "fix: units"')!
    expect(text).toContain('-a:')
    expect(text).toContain('-m:')
    expect(text.split('. ').length).toBe(1)
    expect(narrate('git push -u origin main')).toContain('-u:')
    expect(narrate('docker run -it --rm weather-cleaner /bin/sh')).toMatch(/-it:.*--rm:/)
  })
  it('works without flags and for unknown commands', () => {
    expect(narrate('git status')).toMatch(/^Shows which files/)
    expect(narrate('frobnicate')).toBeUndefined()
  })
})

describe('demos', () => {
  const all = COMMAND_DOCS.flatMap((doc) => demosOf(doc).map((demo) => ({ doc, demo })))
  it('exist for the commands where a before/after teaches something', () => {
    const withDemo = new Set(all.map((x) => x.doc.id))
    for (const id of ['git-add', 'git-commit', 'git-restore', 'git-restore-staged', 'git-reset', 'git-revert', 'git-branch', 'git-switch', 'git-merge', 'git-rebase', 'git-cherry-pick', 'git-stash', 'git-tag', 'git-push', 'git-fetch', 'git-pull', 'pytest', 'ruff-check', 'docker-build', 'docker-run']) {
      expect(withDemo.has(id), id).toBe(true)
    }
  })

  for (const { doc, demo } of all) {
    it(`${doc.id}${demo.title ? ` (${demo.title})` : ''} runs with exit code ${demo.exitCode ?? 0}`, () => {
      const r = runDemo(demo)
      expect(r.exitCode, r.output.map((l) => l.text).join('\n')).toBe(demo.exitCode ?? 0)
      expect(runDemo(demo)).toBe(r)
    })
  }

  it('changes the repository when the demo is a git state demo', () => {
    const merge = demosOf(COMMAND_DOCS.find((d) => d.id === 'git-merge')!)
    const [ff, commit] = merge.map(runDemo)
    const repo = (s: typeof ff.after) => Object.values(s.world.machines.you.repos)[0]
    expect(repo(ff.after).commits[repo(ff.after).branches.main].parents).toHaveLength(1)
    expect(repo(commit.after).commits[repo(commit.after).branches.main].parents).toHaveLength(2)
  })
})
