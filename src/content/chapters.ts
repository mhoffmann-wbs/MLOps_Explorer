// Chapters and mission titles as listed in PLAN.md. The missions themselves (start state, goals, bots) live in
// src/sim/missions/; this light index lets the overview render without loading the simulation (a test keeps them in sync).

export type Category = 'local' | 'github' | 'ci' | 'docker' | 'registry'

export interface ChapterInfo {
  id: string
  title: string
  category: Category
  summary: string
  missions: { id: string; title: string }[]
}

export const CHAPTERS: ChapterInfo[] = [
  {
    id: 'git',
    title: 'Local git',
    category: 'local',
    summary: 'Track your project on your own laptop: the three trees, commits, history, branches, merges and undoing mistakes.',
    missions: [
      { id: 'git-1-hello', title: 'Hello, repository' },
      { id: 'git-2-first-save-points', title: 'First save points' },
      { id: 'git-3-history-detective', title: 'History detective' },
      { id: 'git-4-branch-out', title: 'Branch out' },
      { id: 'git-5-undo', title: 'Undo everything' },
      { id: 'git-6-rewriting-history', title: 'Rewriting history' },
    ],
  },
  {
    id: 'github',
    title: 'GitHub',
    category: 'github',
    summary: 'Share your work: SSH keys, publish vs clone, push and pull with a teammate, forks, pull requests and code review.',
    missions: [
      { id: 'github-1-keys', title: 'Keys to the castle' },
      { id: 'github-2-publish-clone', title: 'Publish vs clone' },
      { id: 'github-3-team-rhythm', title: 'Team rhythm' },
      { id: 'github-4-contributor', title: 'Contributor' },
      { id: 'github-5-maintainer', title: 'Maintainer' },
    ],
  },
  {
    id: 'quality',
    title: 'Quality',
    category: 'local',
    summary: 'Catch problems before anyone else does: tests with pytest, linting and formatting with ruff.',
    missions: [
      { id: 'quality-1-first-tests', title: 'First tests' },
      { id: 'quality-2-lint-format', title: 'Lint & format' },
    ],
  },
  {
    id: 'actions',
    title: 'GitHub Actions',
    category: 'ci',
    summary: 'Let GitHub run your checks: workflow files, triggers, jobs, steps, logs and checks on pull requests.',
    missions: [
      { id: 'actions-1-first-workflow', title: 'First workflow' },
      { id: 'actions-2-red-to-green', title: 'Red to green' },
      { id: 'actions-3-pr-checks', title: 'Parallel checks + PR checks' },
    ],
  },
  {
    id: 'docker',
    title: 'Docker',
    category: 'docker',
    summary: 'Package the project so it runs anywhere: Dockerfiles, layers and the build cache, containers, volumes, compose.',
    missions: [
      { id: 'docker-1-first-image', title: 'First image' },
      { id: 'docker-2-layer-cache', title: 'Layer cache' },
      { id: 'docker-3-data-in-out', title: 'Data in, data out' },
      { id: 'docker-4-slim-composed', title: 'Slim & composed' },
    ],
  },
  {
    id: 'cicd',
    title: 'CI/CD',
    category: 'registry',
    summary: 'Connect everything: secrets, a quality gate and an image that is built and published on every push to main.',
    missions: [
      { id: 'cicd-1-secrets', title: 'Secrets' },
      { id: 'cicd-2-full-pipeline', title: 'The full pipeline' },
    ],
  },
]

export const MISSION_INDEX = CHAPTERS.flatMap((c) => c.missions.map((m) => ({ ...m, chapter: c.id })))
