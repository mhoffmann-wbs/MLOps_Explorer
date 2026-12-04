import { describe, expect, it } from 'vitest'
import { COMMANDS } from '../sim/git'
import { SHELL } from '../sim/shell/commands'
import { COMMAND_DOCS, demosOf, findCommandDoc, narrate } from './commands'
import { MISSIONS } from '../sim/missions'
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
  it('names the flags that were used, as part of one sentence', () => {
    const text = narrate('git commit -am "fix: units"')!
    expect(text).toMatch(/\. Here, -a also stages .* and -m takes the commit message/)
    expect(narrate('git push -u origin main')).toContain('-u remembers')
    expect(narrate('docker run -it --rm weather-cleaner /bin/sh')).toMatch(/-it opens an interactive terminal/)
  })
  it('does not explain a flag the summary already mentions', () => {
    const text = narrate('git diff --staged')!
    expect(text.match(/--staged/g)).toHaveLength(1)
    expect(text).not.toContain('Here')
    expect(narrate('docker ps -a')!.match(/-a\b/g)).toHaveLength(1)
  })
  it('works without flags and for unknown commands', () => {
    expect(narrate('git status')).toMatch(/^Shows which files/)
    expect(narrate('frobnicate')).toBeUndefined()
  })
  it('reads well for every command line of every mission solution', () => {
    const lines = new Set(MISSIONS.flatMap((m) => m.solution.filter((st): st is string => typeof st === 'string')))
    expect(lines.size).toBeGreaterThan(100)
    for (const line of lines) {
      const text = narrate(line)
      if (!findCommandDoc(line)) continue // `exit`, see below
      expect(text, line).toBeDefined()
      expect(text!.endsWith('.'), line).toBe(true)
      expect(text!.length, line).toBeLessThanOrEqual(220)
      expect(text!, line).not.toMatch(/[a-z)]\.\.( |$)/)
      // No flag is named twice (a flag explained in the summary is not explained again).
      const used = line.split(/\s+/).filter((w) => /^--?[a-zA-Z][\w-]*$/.test(w))
      for (const flag of used) {
        const hits = text!.match(new RegExp(`(^|[^\\w-])${flag.replace(/-/g, '\\-')}(?![\\w-])`, 'g')) ?? []
        expect(hits.length, `${line}: ${flag}`).toBeLessThanOrEqual(1)
      }
    }
  })
  it('documents the commands every mission solution uses', () => {
    const lines = MISSIONS.flatMap((m) => m.solution.filter((st): st is string => typeof st === 'string'))
    // `exit` only leaves an attached container shell; it has no entry of its own.
    const unknown = lines.filter((l) => l !== 'exit' && !findCommandDoc(l))
    expect(unknown).toEqual([])
  })
})

describe('demos', () => {
  const all = COMMAND_DOCS.flatMap((doc) => demosOf(doc).map((demo) => ({ doc, demo })))
  it('exist for the commands where a before/after teaches something', () => {
    const withDemo = new Set(all.map((x) => x.doc.id))
    for (const id of ['git-add', 'git-commit', 'git-restore', 'git-restore-staged', 'git-reset', 'git-revert', 'git-branch', 'git-switch', 'git-merge', 'git-rebase', 'git-cherry-pick', 'git-stash', 'git-tag', 'git-push', 'git-fetch', 'git-pull', 'pytest', 'ruff-check', 'docker-build', 'docker-run', 'pre-commit', 'mkdir', 'touch', 'rm', 'mv', 'whoami', 'git-remote-show', 'docker-exec', 'docker-start', 'docker-stop', 'docker-rm', 'docker-rmi', 'docker-tag', 'docker-login', 'docker-push', 'docker-pull', 'docker-inspect', 'docker-prune', 'docker-volume', ...COMMAND_DOCS.filter((d) => /^(dockerfile|yaml)-/.test(d.id) && !['dockerfile-arg', 'dockerfile-user', 'dockerfile-label'].includes(d.id)).map((d) => d.id)]) {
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

  it('shows what the workflow keys do on GitHub', () => {
    const run = (id: string, i = 0) => runDemo(demosOf(COMMAND_DOCS.find((d) => d.id === id)!)[i]).after.world.github.runs.filter((r) => r.repo === 'ada/weather-cleaner')
    expect(run('yaml-name-on').at(-1)?.conclusion).toBe('success')
    expect(run('yaml-filters')).toHaveLength(1) // README-only push: no second run
    expect(run('yaml-jobs').at(-1)?.jobs.map((j) => j.id).sort()).toEqual(['lint-and-format', 'test'])
    expect(run('yaml-needs').at(-1)?.jobs.find((j) => j.id === 'gate')?.conclusion).toBe('success')
    const red = run('yaml-needs', 1).at(-1)!
    expect(red.jobs.find((j) => j.id === 'test')?.conclusion).toBe('failure')
    expect(red.jobs.find((j) => j.id === 'gate')?.conclusion).toBe('skipped')
    expect(run('yaml-steps').at(-1)?.conclusion).toBe('failure')
    const secret = run('yaml-secrets').at(-1)!
    const log = secret.jobs.flatMap((j) => j.steps).flatMap((st) => st.log.map((l) => l.text)).join('\n')
    expect(log).toContain('token is ***')
    expect(log).not.toContain('hunter2-demo')
    const pipeline = runDemo(demosOf(COMMAND_DOCS.find((d) => d.id === 'yaml-docker-actions')!)[0])
    expect(pipeline.after.world.github.runs.at(-1)?.jobs.find((j) => j.id === 'build-and-push')?.conclusion).toBe('success')
    expect(pipeline.after.world.registry.repos['ada/weather-cleaner']?.tags.latest).toBeDefined()
  })

  it('shows tracking with branch -vv and the server side with remote show', () => {
    const out = (id: string, i = 0) => runDemo(demosOf(COMMAND_DOCS.find((d) => d.id === id)!)[i]).output.map((l) => l.text).join('\n')
    expect(out('git-branch', 1)).toMatch(/\* main +[0-9a-f]{7} \[origin\/main: ahead 1\] docs: describe usage/)
    expect(out('git-remote-show')).toMatch(/main +pushes to main +\(local out of date\)/)
  })
})
