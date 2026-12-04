// The scenarios behind the `verified` quizzes, replayed in the engine by the quiz tests. Kept apart from the quiz
// text so the overview can show quizzes without loading the simulation.
import { status } from '../sim/git/repo'
import { COMMITTED_BASE } from '../sim/missions/chapter1'
import { laptop, prepare, projectRepo } from '../sim/missions/runner'
import type { MissionState, Step } from '../sim/missions/types'
import { FORECAST_PY } from '../sim/project/files'
import { exec } from '../sim/world'

export interface Prediction {
  start: () => MissionState
  /** Runs before the question's moment (on the student's laptop). */
  setup: Step[]
  command: string
  /** Which choice is right, judged from the engine's result. */
  judge: (r: { before: MissionState; after: MissionState; output: string; exitCode: number }) => number
}

const committed = (extra: Step[] = []) => prepare(laptop(), 'you', [...COMMITTED_BASE, ...extra])

export const PREDICTIONS: Record<string, Prediction> = {
  'ignore-env': {
    start: () => prepare(laptop(), 'you', ['git init', 'echo ".env" > .gitignore']),
    setup: [],
    command: 'git add .',
    judge: ({ after }) => ('.env' in projectRepo(after)!.index ? 0 : 1),
  },
  'merge-ff': {
    start: () => committed(),
    setup: ['git switch -c feature/forecast', { edit: 'src/forecast.py', content: FORECAST_PY }, 'git add src/forecast.py', 'git commit -m "feat: forecast tomorrow"', 'git switch main'],
    command: 'git merge feature/forecast',
    judge: ({ after, output }) => {
      if (/CONFLICT/.test(output)) return 2
      const repo = projectRepo(after)!
      return repo.commits[repo.branches.main].parents.length > 1 ? 1 : 0
    },
  },
  'reset-soft': {
    start: () => committed(),
    setup: [{ edit: 'README.md', content: (c) => c + '\nRun the tests with `pytest`.\n' }, 'git commit -am "docs: explain how to run the tests"'],
    command: 'git reset --soft HEAD~1',
    judge: ({ after }) => {
      const st = status(after.world.machines.you, projectRepo(after)!)
      return st.staged.some((e) => e.path === 'README.md') ? 1 : st.unstaged.some((e) => e.path === 'README.md') ? 2 : 0
    },
  },
  'rebase-hashes': {
    start: () => committed(),
    setup: [
      'git switch -c feature/forecast',
      { edit: 'src/forecast.py', content: FORECAST_PY },
      'git add src/forecast.py',
      'git commit -m "feat: forecast tomorrow"',
      'git switch main',
      { edit: 'README.md', content: (c) => c + '\nSee CONTRIBUTING for the workflow.\n' },
      'git commit -am "docs: link the workflow"',
      'git switch feature/forecast',
    ],
    command: 'git rebase main',
    judge: ({ before, after }) => (projectRepo(before)!.branches['feature/forecast'] === projectRepo(after)!.branches['feature/forecast'] ? 0 : 1),
  },
}

export function playPrediction(p: Prediction) {
  const before = prepare(p.start().world, 'you', p.setup)
  const r = exec(before.world, 'you', p.command)
  const after: MissionState = { ...before, world: r.world }
  return { before, after, output: r.output.map((l) => l.text).join('\n'), exitCode: r.exitCode }
}
