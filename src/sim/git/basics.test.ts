import { describe, expect, it } from 'vitest'
import { starterSession } from '../testkit'

describe('init, config, status, add, commit', () => {
  it('initialises a repository and shows untracked files', () => {
    const s = starterSession()
    expect(s.ok('git init')).toBe('Initialized empty Git repository in /home/you/weather-cleaner/.git/')
    expect(s.ok('git init')).toMatch(/^Reinitialized existing/)
    const out = s.ok('git status')
    expect(out).toContain('On branch main')
    expect(out).toContain('No commits yet')
    expect(out).toContain('\t.env')
    expect(out).toContain('\tdata/')
    expect(out).toContain('nothing added to commit but untracked files present')
  })

  it('refuses git commands outside a repository', () => {
    const s = starterSession()
    expect(s.fails('git status')).toBe('fatal: not a git repository (or any of the parent directories): .git')
    expect(s.last!.exitCode).toBe(128)
  })

  it('asks who you are before the first commit', () => {
    const s = starterSession({ configured: false })
    s.ok('git init')
    s.ok('git add README.md')
    expect(s.fails('git commit -m "docs: add README"')).toContain('*** Please tell me who you are.')
    s.ok('git config --global user.name "Ada Lovelace"')
    s.ok('git config --global user.email ada@example.com')
    expect(s.ok('git config user.name')).toBe('Ada Lovelace')
    expect(s.ok('git config --list')).toContain('user.email=ada@example.com')
    expect(s.ok('git commit -m "docs: add README"')).toMatch(/^\[main \(root-commit\) [0-9a-f]{7}\] docs: add README\n 1 file changed, \d+ insertions\(\+\)\n create mode 100644 README.md$/)
  })

  it('stages and commits, then reports a clean tree', () => {
    const s = starterSession()
    s.ok('git init')
    s.ok('git add requirements.txt')
    expect(s.ok('git status --short')).toContain('A  requirements.txt')
    s.ok('git commit -m "chore: add project dependencies"')
    s.ok('echo ".env" > .gitignore')
    s.ok('git add .')
    const st = s.ok('git status')
    expect(st).not.toContain('.env\n')
    expect(st).toContain('new file:   .gitignore')
    s.ok('git commit -m "chore: add project files"')
    expect(s.ok('git status')).toBe('On branch main\nnothing to commit, working tree clean')
    expect(Object.keys(s.repo.index).sort()).toEqual(['.gitignore', 'README.md', 'data/raw_readings.csv', 'requirements.txt', 'src/clean.py'])
  })

  it('refuses to add an ignored file without -f', () => {
    const s = starterSession()
    s.ok('git init')
    s.ok('echo ".env" > .gitignore')
    const out = s.fails('git add .env README.md')
    expect(out).toContain('The following paths are ignored by one of your .gitignore files:')
    expect(out).toContain('hint: Use -f if you really want to add them.')
    expect(s.repo.index['README.md']).toBeDefined()
    expect(s.repo.index['.env']).toBeUndefined()
  })

  it('stops tracking a committed secret with rm --cached', () => {
    const s = starterSession()
    s.ok('git init')
    s.ok('git add .')
    s.ok('git commit -m "chore: initial commit"')
    expect(s.repo.index['.env']).toBeDefined()
    s.ok('echo ".env" >> .gitignore')
    expect(s.ok('git rm --cached .env')).toBe("rm '.env'")
    s.ok('git add .gitignore')
    s.ok('git commit -m "chore: stop tracking .env"')
    expect(s.repo.index['.env']).toBeUndefined()
    expect(s.file('.env')).toBeDefined()
    expect(s.ok('git status')).toContain('working tree clean')
  })

  it('shows unstaged and staged diffs', () => {
    const s = starterSession()
    s.ok('git init && git add . && git commit -m "chore: initial commit"')
    s.ok('echo "numpy" >> requirements.txt')
    const diff = s.ok('git diff')
    expect(diff).toContain('diff --git a/requirements.txt b/requirements.txt')
    expect(diff).toContain('@@ -1 +1,2 @@')
    expect(diff).toContain('+numpy')
    expect(s.ok('git diff --staged')).toBe('')
    s.ok('git add requirements.txt')
    expect(s.ok('git diff')).toBe('')
    expect(s.ok('git diff --staged')).toContain('+numpy')
  })

  it('explains an empty commit message and nothing to commit', () => {
    const s = starterSession()
    s.ok('git init && git add . && git commit -m "chore: initial commit"')
    expect(s.fails('git commit')).toContain('no text editor')
    expect(s.fails('git commit -m "nothing"')).toContain('nothing to commit, working tree clean')
  })

  it('commits tracked changes with -am', () => {
    const s = starterSession()
    s.ok('git init && git add . && git commit -m "chore: initial commit"')
    s.ok('echo "numpy" >> requirements.txt')
    expect(s.ok('git commit -am "chore: add numpy"')).toContain('1 file changed, 1 insertion(+)')
  })

  it('suggests similar commands for typos', () => {
    const s = starterSession()
    expect(s.fails('git stauts')).toContain('The most similar command is\n\tstatus')
    expect(s.fails('git bisect start')).toContain('not supported in this simulation')
    expect(s.ok('git --version')).toMatch(/^git version /)
  })
})

describe('shell', () => {
  it('navigates and edits files', () => {
    const s = starterSession()
    expect(s.ok('pwd')).toBe('/home/you/weather-cleaner')
    expect(s.ok('ls')).toBe('data/  README.md  requirements.txt  src/')
    expect(s.ok('ls -a')).toContain('.env')
    s.ok('mkdir tests && touch tests/test_clean.py')
    expect(s.ok('ls tests')).toBe('test_clean.py')
    s.ok('cd src')
    expect(s.ok('cat clean.py')).toContain('def load_readings(path):')
    s.ok('cd ..')
    expect(s.fails('cd nowhere')).toBe('cd: no such file or directory: nowhere')
    expect(s.fails('python src/clean.py')).toContain("ModuleNotFoundError: No module named 'pandas'")
    expect(s.fails('lss')).toBe('command not found: lss')
  })

  it('shows a virtual .git folder', () => {
    const s = starterSession()
    s.ok('git init')
    expect(s.ok('ls -a')).toContain('.git/')
    expect(s.ok('ls .git')).toBe('HEAD  config  description  hooks/  index  info/  objects/  refs/')
    expect(s.ok('cat .git/HEAD')).toBe('ref: refs/heads/main')
    s.ok('git add README.md && git commit -m "docs: add README"')
    expect(s.ok('cat .git/refs/heads/main')).toBe(s.repo.branches.main)
    expect(s.fails('touch .git/hack')).toContain('read-only')
  })

  it('runs && chains and stops after a failure', () => {
    const s = starterSession()
    s.run('cd nowhere && echo never')
    expect(s.last!.output.map((l) => l.text)).toEqual(['cd: no such file or directory: nowhere'])
    expect(s.ok('cd nowhere || echo fallback')).toContain('fallback')
  })
})
