// Chapters and missions as listed in PLAN.md. Mission content (start state, goals, bots) lives in src/sim/missions/.

export type Category = 'local' | 'github' | 'ci' | 'docker' | 'registry'

export interface ChapterInfo {
  id: string
  title: string
  category: Category
  summary: string
  missions: string[]
}

export const CHAPTERS: ChapterInfo[] = [
  {
    id: 'git',
    title: 'Local git',
    category: 'local',
    summary: 'Track your project on your own laptop: the three trees, commits, history, branches, merges and undoing mistakes.',
    missions: ['Hello, repository', 'First save points', 'History detective', 'Branch out', 'Undo everything', 'Rewriting history (stretch)'],
  },
  {
    id: 'github',
    title: 'GitHub',
    category: 'github',
    summary: 'Share your work: SSH keys, publish vs clone, push and pull with a teammate, forks, pull requests and code review.',
    missions: ['Keys to the castle', 'Publish vs clone', 'Team rhythm', 'Contributor', 'Maintainer'],
  },
  {
    id: 'quality',
    title: 'Quality',
    category: 'local',
    summary: 'Catch problems before anyone else does: tests with pytest, linting and formatting with ruff.',
    missions: ['First tests', 'Lint & format'],
  },
  {
    id: 'actions',
    title: 'GitHub Actions',
    category: 'ci',
    summary: 'Let GitHub run your checks: workflow files, triggers, jobs, steps, logs and checks on pull requests.',
    missions: ['First workflow', 'Red to green', 'Parallel checks + PR checks'],
  },
  {
    id: 'docker',
    title: 'Docker',
    category: 'docker',
    summary: 'Package the project so it runs anywhere: Dockerfiles, layers and the build cache, containers, volumes, compose.',
    missions: ['First image', 'Layer cache', 'Data in, data out', 'Slim & composed'],
  },
  {
    id: 'cicd',
    title: 'CI/CD',
    category: 'registry',
    summary: 'Connect everything: secrets, a quality gate and an image that is built and published on every push to main.',
    missions: ['Secrets', 'The full pipeline'],
  },
]
