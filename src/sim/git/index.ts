// `git <subcommand>` dispatch.
import { Fail, print, type Ctx } from '../context'
import { branch, checkout, switchCmd, tag } from './commands/branch'
import { commitCmd } from './commands/commit'
import { diff, log, reflog, show } from './commands/history'
import { merge } from './commands/merge'
import { reset, stash } from './commands/reset'
import { cherryPick, rebase, revert } from './commands/sequencer'
import { config, init } from './commands/setup'
import { add, mv, restore, rm, statusCmd } from './commands/stage'

type Handler = (ctx: Ctx, args: string[]) => void

export const GIT_VERSION = '2.47.1'

const COMMANDS: Record<string, Handler> = {
  init,
  config,
  status: statusCmd,
  add,
  rm,
  mv,
  restore,
  commit: commitCmd,
  log,
  show,
  diff,
  reflog,
  branch,
  switch: switchCmd,
  checkout,
  tag,
  merge,
  reset,
  revert,
  stash,
  'cherry-pick': cherryPick,
  rebase,
}

/** Real git commands this simulation will support later, and where. */
const LATER: Record<string, string> = {
  push: 'the GitHub chapter',
  pull: 'the GitHub chapter',
  fetch: 'the GitHub chapter',
  clone: 'the GitHub chapter',
  remote: 'the GitHub chapter',
}

/** Real git commands that are out of scope for this simulation. */
const UNSUPPORTED = ['bisect', 'blame', 'clean', 'submodule', 'worktree', 'gc', 'grep', 'archive', 'am', 'apply', 'format-patch', 'notes', 'shortlog', 'describe', 'sparse-checkout', 'lfs']

const USAGE = `usage: git [--version] <command> [<args>]

These are common Git commands:

start a working area
   init       Create an empty Git repository or reinitialize an existing one

work on the current change
   add        Add file contents to the index
   mv         Move or rename a file, a directory, or a symlink
   restore    Restore working tree files
   rm         Remove files from the working tree and from the index

examine the history and state
   diff       Show changes between commits, commit and working tree, etc
   log        Show commit logs
   show       Show various types of objects
   status     Show the working tree status

grow, mark and tweak your common history
   branch     List, create, or delete branches
   commit     Record changes to the repository
   merge      Join two or more development histories together
   rebase     Reapply commits on top of another base tip
   reset      Reset current HEAD to the specified state
   switch     Switch branches
   tag        Create, list, delete or verify a tag object

undo and recover
   revert     Revert some existing commits
   stash      Stash the changes in a dirty working directory away
   reflog     Manage reflog information
   cherry-pick  Apply the changes introduced by some existing commits`

function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
  }
  return d[a.length][b.length]
}

export function git(ctx: Ctx, args: string[]) {
  const [sub, ...rest] = args
  if (!sub || sub === 'help' || sub === '--help' || sub === '-h') {
    print(ctx, USAGE)
    if (!sub) ctx.exitCode = 1
    return
  }
  if (sub === '--version' || sub === 'version' || sub === '-v') {
    print(ctx, `git version ${GIT_VERSION}`)
    return
  }
  if (rest.includes('--help') || rest.includes('-h')) {
    print(ctx, `See the cheat sheet for 'git ${sub}' and its options.`, 'hint')
    return
  }
  const handler = COMMANDS[sub]
  if (handler) {
    handler(ctx, rest)
    return
  }
  if (sub in LATER) throw new Fail(`git ${sub}: not available yet in this simulation (it arrives with ${LATER[sub]}).`, 1)
  if (UNSUPPORTED.includes(sub)) throw new Fail(`git ${sub}: not supported in this simulation.`, 1)

  const known = [...Object.keys(COMMANDS), ...Object.keys(LATER)]
  const best = Math.min(...known.map((k) => distance(sub, k)))
  const similar = known.filter((k) => distance(sub, k) === best && best <= 2)
  const lines = [`git: '${sub}' is not a git command. See 'git --help'.`]
  if (similar.length) lines.push('', `The most similar command${similar.length > 1 ? 's are' : ' is'}`, ...similar.map((s) => `\t${s}`))
  throw new Fail(lines.join('\n'), 1)
}
