import { describe, expect, it } from 'vitest'
import { Session, starterSession } from '../testkit'

/** A repo with one commit on main. */
function committed(): Session {
  const s = starterSession()
  s.ok('git init && echo ".env" > .gitignore && git add . && git commit -m "chore: initial commit"')
  return s
}

const oneline = (s: Session) => s.ok('git log --oneline --graph --all').replace(/[0-9a-f]{7}/g, 'H')

describe('branches and merges', () => {
  it('fast-forwards when main has not moved', () => {
    const s = committed()
    s.ok('git switch -c feature/forecast')
    s.ok('echo "def predict(): pass" > src/forecast.py && git add . && git commit -m "feat: add forecast stub"')
    s.ok('git switch main')
    expect(s.file('src/forecast.py')).toBeUndefined()
    const out = s.ok('git merge feature/forecast')
    expect(out).toMatch(/^Updating [0-9a-f]{7}\.\.[0-9a-f]{7}\nFast-forward\n src\/forecast\.py \| 1 \+/)
    expect(s.repo.branches.main).toBe(s.repo.branches['feature/forecast'])
    expect(s.ok('git branch -d feature/forecast')).toMatch(/^Deleted branch feature\/forecast \(was [0-9a-f]{7}\)\.$/)
  })

  it('creates a merge commit when histories diverged', () => {
    const s = committed()
    s.ok('git switch -c feature')
    s.ok('echo "# todo" >> src/clean.py && git commit -am "feat: note"')
    s.ok('git switch main')
    s.ok('echo "More." >> README.md && git commit -am "docs: more"')
    expect(s.ok('git merge feature')).toContain("Merge made by the 'ort' strategy.")
    expect(oneline(s)).toBe(
      [
        "* H (HEAD -> main) Merge branch 'feature'",
        '|\\',
        '* | H docs: more',
        '| * H (feature) feat: note',
        '|/',
        '* H chore: initial commit',
      ].join('\n'),
    )
    expect(s.repo.commits[s.repo.branches.main].parents).toHaveLength(2)
  })

  it('stops on a conflict, then concludes with add + commit', () => {
    const s = committed()
    s.ok('git switch -c pin && echo "pandas==2.2" > requirements.txt && git commit -am "chore: pin pandas"')
    s.ok('git switch main && echo "pandas>=2" > requirements.txt && git commit -am "chore: require pandas 2"')
    expect(s.fails('git merge pin')).toContain('CONFLICT (content): Merge conflict in requirements.txt')
    expect(s.file('requirements.txt')).toBe('<<<<<<< HEAD\npandas>=2\n=======\npandas==2.2\n>>>>>>> pin\n')
    expect(s.ok('git status')).toContain('both modified:   requirements.txt')
    expect(s.fails('git commit -m "merge"')).toContain('Committing is not possible because you have unmerged files.')
    s.edit('requirements.txt', 'pandas==2.2\n')
    s.ok('git add requirements.txt')
    expect(s.ok('git status')).toContain('All conflicts fixed but you are still merging.')
    expect(s.ok('git commit')).toMatch(/^\[main [0-9a-f]{7}\] Merge branch 'pin'$/)
    expect(s.repo.op).toBeNull()
  })

  it('aborts a conflicted merge back to the previous state', () => {
    const s = committed()
    s.ok('git switch -c pin && echo "pandas==2.2" > requirements.txt && git commit -am "chore: pin pandas"')
    s.ok('git switch main && echo "pandas>=2" > requirements.txt && git commit -am "chore: require pandas 2"')
    s.fails('git merge pin')
    s.ok('git merge --abort')
    expect(s.file('requirements.txt')).toBe('pandas>=2\n')
    expect(s.ok('git status')).toContain('working tree clean')
  })

  it('protects local changes when switching or merging', () => {
    const s = committed()
    s.ok('git switch -c other && echo "x" >> README.md && git commit -am "docs: x" && git switch main')
    s.ok('echo "local" >> README.md')
    expect(s.fails('git switch other')).toContain('Your local changes to the following files would be overwritten by checkout:\n\tREADME.md')
    expect(s.fails('git merge other')).toContain('would be overwritten by merge')
    // Unrelated local changes travel along.
    s.ok('git restore README.md && echo "numpy" >> requirements.txt')
    expect(s.ok('git switch other')).toBe("M\trequirements.txt\nSwitched to branch 'other'")
  })

  it('refuses to delete unmerged branches with -d', () => {
    const s = committed()
    s.ok('git switch -c idea && echo "x" >> README.md && git commit -am "docs: idea" && git switch main')
    expect(s.fails('git branch -d idea')).toContain("hint: If you are sure you want to delete it, run 'git branch -D idea'")
    s.ok('git branch -D idea')
    expect(s.repo.branches.idea).toBeUndefined()
  })

  it('switches back with "-" and lists branches', () => {
    const s = committed()
    s.ok('git branch feature/a')
    s.ok('git switch feature/a')
    s.ok('git switch -')
    expect(s.ok('git branch')).toBe('  feature/a\n* main')
    expect(s.fails('git branch "bad name"')).toBe("fatal: 'bad name' is not a valid branch name")
  })

  it('detaches HEAD and warns about commits left behind', () => {
    const s = committed()
    s.ok('echo "v2" >> README.md && git commit -am "docs: v2"')
    expect(s.ok('git checkout HEAD~1')).toContain("You are in 'detached HEAD' state.")
    s.ok('echo "experiment" >> README.md && git commit -am "docs: experiment"')
    expect(s.ok('git status')).toMatch(/^HEAD detached at [0-9a-f]{7}/)
    const out = s.ok('git switch main')
    expect(out).toContain('Warning: you are leaving 1 commit behind')
    expect(out).toContain('git branch <new-branch-name>')
  })

  it('rebases a branch onto main and continues after a conflict', () => {
    const s = committed()
    s.ok('git switch -c feature && echo "feature" >> README.md && git commit -am "docs: feature note"')
    s.ok('git switch main && echo "main" >> README.md && git commit -am "docs: main note"')
    s.ok('git switch feature')
    expect(s.fails('git rebase main')).toContain('Could not apply')
    expect(s.ok('git status')).toContain("You are currently rebasing branch 'feature'")
    s.edit('README.md', s.file('README.md')!.replace(/^(<<<<<<<|=======|>>>>>>>).*\n/gm, ''))
    s.ok('git add README.md')
    expect(s.ok('git rebase --continue')).toBe('Successfully rebased and updated refs/heads/feature.')
    expect(oneline(s)).toBe(['* H (HEAD -> feature) docs: feature note', '* H (main) docs: main note', '* H chore: initial commit'].join('\n'))
  })

  it('aborts a rebase to the original branch tip', () => {
    const s = committed()
    s.ok('git switch -c feature && echo "feature" >> README.md && git commit -am "docs: feature note"')
    const tip = s.repo.branches.feature
    s.ok('git switch main && echo "main" >> README.md && git commit -am "docs: main note" && git switch feature')
    s.fails('git rebase main')
    s.ok('git rebase --abort')
    expect(s.repo.head).toEqual({ type: 'branch', name: 'feature' })
    expect(s.repo.branches.feature).toBe(tip)
    expect(s.ok('git status')).toContain('working tree clean')
  })

  it('cherry-picks a single commit from another branch', () => {
    const s = committed()
    s.ok('git switch -c hotfix && echo "fix" >> src/clean.py && git commit -am "fix: urgent" && echo "y" >> README.md && git commit -am "docs: y"')
    s.ok('git switch main')
    expect(s.ok('git cherry-pick hotfix~1')).toMatch(/^\[main [0-9a-f]{7}\] fix: urgent\n 1 file changed, 1 insertion\(\+\)$/)
    expect(s.file('src/clean.py')).toContain('fix')
    expect(s.file('README.md')).not.toContain('y\n')
  })

  it('tags releases, lightweight and annotated', () => {
    const s = committed()
    s.ok('git tag v0.1')
    s.ok('git tag -a v1.0 -m "First release"')
    expect(s.ok('git tag')).toBe('v0.1\nv1.0')
    expect(s.ok('git log --oneline')).toContain('(HEAD -> main, tag: v0.1, tag: v1.0)')
    expect(s.ok('git show v1.0')).toMatch(/^tag v1\.0\nTagger: Ada Lovelace/)
    expect(s.fails('git tag v0.1')).toBe("fatal: tag 'v0.1' already exists")
  })
})

describe('undoing things', () => {
  it('restores working tree and staged changes', () => {
    const s = committed()
    s.ok('echo "oops" >> README.md')
    s.ok('git restore README.md')
    expect(s.file('README.md')).not.toContain('oops')
    s.ok('echo "keep" >> README.md && git add README.md')
    s.ok('git restore --staged README.md')
    expect(s.ok('git status -s')).toBe(' M README.md')
    expect(s.fails('git restore nope.txt')).toBe("error: pathspec 'nope.txt' did not match any file(s) known to git")
  })

  it('amends the last commit with a forgotten file', () => {
    const s = committed()
    s.ok('echo "numpy" >> requirements.txt && git commit -am "chore: add numpy"')
    const before = s.repo.branches.main
    s.ok('echo "Uses numpy." >> README.md && git add README.md')
    s.ok('git commit --amend --no-edit')
    const after = s.repo.commits[s.repo.branches.main]
    expect(after.hash).not.toBe(before)
    expect(after.message).toBe('chore: add numpy')
    expect(after.parents).toEqual(s.repo.commits[before].parents)
    expect(s.ok('git reflog -n 1')).toContain('commit (amend): chore: add numpy')
  })

  it('reverts a pushed commit with a new commit', () => {
    const s = committed()
    s.ok('echo "bad" >> README.md && git commit -am "docs: bad idea"')
    const bad = s.repo.branches.main
    expect(s.ok('git revert HEAD')).toMatch(/^\[main [0-9a-f]{7}\] Revert "docs: bad idea"/)
    const revert = s.repo.commits[s.repo.branches.main]
    expect(revert.message).toBe(`Revert "docs: bad idea"\n\nThis reverts commit ${bad}.`)
    expect(s.file('README.md')).not.toContain('bad')
  })

  it.each([
    ['--soft', 'M  README.md'],
    ['--mixed', ' M README.md'],
    ['--hard', ''],
  ])('reset %s HEAD~1 moves the branch and treats changes accordingly', (mode, short) => {
    const s = committed()
    s.ok('echo "more" >> README.md && git commit -am "docs: more"')
    s.ok(`git reset ${mode} HEAD~1`)
    expect(s.ok('git log --oneline')).toMatch(/^[0-9a-f]{7} \(HEAD -> main\) chore: initial commit$/)
    expect(s.ok('git status -s')).toBe(short)
  })

  it('unstages with git reset <file>', () => {
    const s = committed()
    s.ok('echo "x" >> README.md && git add README.md')
    expect(s.ok('git reset README.md')).toBe('Unstaged changes after reset:\nM\tREADME.md')
  })

  it('recovers a lost commit with the reflog', () => {
    const s = committed()
    s.ok('echo "precious" >> README.md && git commit -am "docs: precious work"')
    const lost = s.repo.branches.main
    s.ok('git reset --hard HEAD~1')
    expect(s.ok('git reflog')).toMatch(/HEAD@\{1\}: commit: docs: precious work/)
    s.ok('git reset --hard HEAD@{1}')
    expect(s.repo.branches.main).toBe(lost)
    expect(s.file('README.md')).toContain('precious')
  })

  it('stashes unfinished work for an urgent fix and pops it back', () => {
    const s = committed()
    s.ok('echo "# half-done" >> src/clean.py')
    s.ok('git stash')
    expect(s.ok('git status')).toContain('working tree clean')
    expect(s.ok('git stash list')).toMatch(/^stash@\{0\}: WIP on main: [0-9a-f]{7} chore: initial commit$/)
    s.ok('echo "fix" >> README.md && git commit -am "fix: urgent readme fix"')
    expect(s.ok('git stash pop')).toContain('Dropped stash@{0}')
    expect(s.file('src/clean.py')).toContain('# half-done')
    expect(s.repo.stash).toHaveLength(0)
    expect(s.fails('git stash pop')).toBe('No stash entries found.')
  })

  it('keeps the stash when popping conflicts', () => {
    const s = committed()
    s.ok('echo "stashed" >> README.md && git stash')
    s.ok('echo "committed" >> README.md && git commit -am "docs: change"')
    const out = s.fails('git stash pop')
    expect(out).toContain('CONFLICT (content): Merge conflict in README.md')
    expect(out).toContain('The stash entry is kept in case you need it again.')
    expect(s.repo.stash).toHaveLength(1)
    expect(s.file('README.md')).toContain('<<<<<<< Updated upstream')
  })

  it('deleting .git forgets the repository', () => {
    const s = committed()
    s.ok('rm -rf .git')
    expect(s.fails('git log')).toContain('not a git repository')
    expect(s.file('README.md')).toBeDefined()
  })
})
