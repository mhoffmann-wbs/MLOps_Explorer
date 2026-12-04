// Context-sensitive next-step suggestions shown above the terminal input. Clicking one types it; it never runs it.
import { currentBranch, findRepo, headHash, status } from '../../sim/git/repo'
import type { Machine } from '../../sim/types'

export interface Suggestion {
  command: string
  /** Selection after typing, e.g. inside the quotes of `-m ""` or over a `<placeholder>`. */
  select?: [number, number]
  why: string
}

const placeholder = (command: string): Suggestion['select'] => {
  const i = command.indexOf('<')
  if (i !== -1) return [i, command.indexOf('>', i) + 1]
  const q = command.indexOf('""')
  return q !== -1 ? [q + 1, q + 1] : undefined
}
const s = (command: string, why: string): Suggestion => ({ command, why, select: placeholder(command) })

export function suggestions(m: Machine): Suggestion[] {
  const repo = findRepo(m)
  if (!repo) return [s('git init', 'turn this folder into a repository'), s('ls -a', 'see what is here'), s('git --version', 'check git is installed')]

  const st = status(m, repo)
  const op = repo.op
  if (op) {
    const verb = op.kind
    if (st.unmerged.length) {
      return [
        s('git status', 'see which files have conflicts'),
        s(`git add ${st.unmerged[0]}`, 'mark the file as resolved (after fixing it)'),
        s(`git ${verb} --abort`, `cancel the ${verb}`),
      ]
    }
    return verb === 'merge'
      ? [s('git commit', 'conclude the merge'), s('git merge --abort', 'cancel the merge')]
      : [s(`git ${verb} --continue`, `carry on with the ${verb}`), s(`git ${verb} --abort`, `cancel the ${verb}`)]
  }
  if (st.unmerged.length) return [s(`git add ${st.unmerged[0]}`, 'mark the conflict as resolved'), s('git status', 'see what is left')]

  const out: Suggestion[] = []
  if (repo.head.type === 'detached') out.push(s('git switch main', 'leave detached HEAD'), s('git switch -c <new-branch>', 'keep this as a branch'))
  if (st.staged.length) out.push(s('git commit -m ""', 'save the staged changes'), s('git diff --staged', 'review what you staged'))
  if (st.untracked.length || st.unstaged.length) {
    out.push(s('git status', 'see what changed'))
    if (st.unstaged.length) out.push(s('git diff', 'see the changes line by line'))
    out.push(s('git add .', 'stage everything here'))
  }
  if (!headHash(repo) && !out.length) out.push(s('git status', 'see what git sees'))
  if (headHash(repo) && !st.staged.length && !st.unstaged.length) {
    out.push(s('git log --oneline --graph --all', 'see the history'))
    if (currentBranch(repo) === 'main') out.push(s('git switch -c feature/<name>', 'start a branch'))
    else if (currentBranch(repo)) out.push(s('git switch main', 'go back to main'))
  }
  if (repo.stash.length) out.push(s('git stash pop', 'bring back your stashed work'))
  return out.slice(0, 4)
}

/** The command buttons (switchable panel). Each types a template into the terminal. */
export const COMMAND_GROUPS: { title: string; commands: { label: string; command: string }[] }[] = [
  {
    title: 'Basics',
    commands: [
      { label: 'status', command: 'git status' },
      { label: 'add all', command: 'git add .' },
      { label: 'commit', command: 'git commit -m ""' },
      { label: 'diff', command: 'git diff' },
      { label: 'log', command: 'git log --oneline --graph --all' },
    ],
  },
  {
    title: 'Branches',
    commands: [
      { label: 'list', command: 'git branch' },
      { label: 'new branch', command: 'git switch -c <branch-name>' },
      { label: 'switch', command: 'git switch <branch>' },
      { label: 'merge', command: 'git merge <branch>' },
      { label: 'delete', command: 'git branch -d <branch>' },
    ],
  },
  {
    title: 'Undo',
    commands: [
      { label: 'discard edit', command: 'git restore <file>' },
      { label: 'unstage', command: 'git restore --staged <file>' },
      { label: 'amend', command: 'git commit --amend -m ""' },
      { label: 'revert', command: 'git revert HEAD' },
      { label: 'reset', command: 'git reset --soft HEAD~1' },
      { label: 'stash', command: 'git stash' },
      { label: 'stash pop', command: 'git stash pop' },
      { label: 'reflog', command: 'git reflog' },
    ],
  },
]

export const templateSelection = placeholder
