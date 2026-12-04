// Chapter 6, CI/CD: an access token and GitHub secrets, then the full pipeline that publishes the image from main.
import { withHubUsers } from '../docker/setup'
import { reachable } from '../git/repo'
import { DOCKERFILE, DOCKERIGNORE } from '../project/docker'
import { CI_PARALLEL, CI_PIPELINE, WORKFLOW_PATH } from '../project/workflows'
import type { WorkflowRun } from '../types'
import { publishedQuality } from './chapter4'
import { goal, prepare, projectRepo, ran } from './runner'
import type { Mission, MissionState, Step } from './types'

const ADA_REPO = 'ada/weather-cleaner'
const IMAGE = 'ada/weather-cleaner'
const BRANCH = 'ci/build-and-push'
/** Robin's "quick fix": the build-and-push job with Ada's registry password typed straight into the workflow. */
const LEAKY_PASSWORD = 'ada-hub-pass-1'
const CI_LEAKY = CI_PIPELINE.replace('${{ secrets.DOCKERHUB_USERNAME }}\n', 'ada\n')
  .replace('${{ secrets.DOCKERHUB_TOKEN }}', LEAKY_PASSWORD)
  .replace('${{ secrets.DOCKERHUB_USERNAME }}/weather-cleaner', 'ada/weather-cleaner')

const activeTokens = (s: MissionState) => s.world.registry.users.ada?.tokens ?? []
const writeToken = (s: MissionState) => activeTokens(s).find((t) => t.scope !== 'read')
const secrets = (s: MissionState) => s.world.github.repos[ADA_REPO]?.secrets ?? {}
const hubTag = (s: MissionState, tag: string) => s.world.registry.repos[IMAGE]?.tags[tag]

/** The project from Chapter 4 on GitHub (CI_PARALLEL on main), Docker running with the image built, registry accounts. */
function cicdProject(extra: Step[]): MissionState {
  const published = publishedQuality([
    { edit: WORKFLOW_PATH, content: CI_PARALLEL },
    { edit: 'Dockerfile', content: DOCKERFILE },
    { edit: '.dockerignore', content: DOCKERIGNORE },
    'git add .',
    'git commit -m "ci: run tests and lint in parallel; add the Dockerfile"',
    'git push',
    'open -a Docker',
    'docker build -t weather-cleaner .',
  ])
  return prepare(withHubUsers(published.world), 'you', extra)
}

// ---- 1. Secrets ----

const secretsMission: Mission = {
  id: 'cicd-1-secrets',
  chapter: 'cicd',
  title: 'Secrets',
  machine: 'you',
  student: 'ada',
  start: () => cicdProject([`git switch -c ${BRANCH}`, { edit: WORKFLOW_PATH, content: CI_LEAKY }]),
  goals: [
    goal('token', 'Create an access token with write access on the registry', (s) => !!writeToken(s)),
    goal('secrets', 'Store DOCKERHUB_USERNAME and DOCKERHUB_TOKEN as secrets on GitHub', (s) => {
      const sec = secrets(s)
      return sec.DOCKERHUB_USERNAME?.value === 'ada' && activeTokens(s).some((t) => t.value === sec.DOCKERHUB_TOKEN?.value && t.scope !== 'read')
    }),
    goal('trap', 'Replace the hard-coded password with secrets and commit the workflow (without the password anywhere in history)', (s) => {
      const repo = projectRepo(s)
      const tip = repo?.branches[BRANCH]
      if (!repo || !tip) return false
      const yml = repo.commits[tip].tree[WORKFLOW_PATH] ?? ''
      const history = [...reachable(repo, [tip])].map((h) => repo.commits[h].tree[WORKFLOW_PATH] ?? '')
      return /\$\{\{\s*secrets\.DOCKERHUB_TOKEN\s*\}\}/.test(yml) && !history.some((t) => t.includes(LEAKY_PASSWORD))
    }),
    goal('manual', 'Log in with the token and push a tagged image by hand', (s) =>
      ran(s, /^\s*docker login\b/, { output: /Login Succeeded/ }) && Object.values(s.world.registry.repos[IMAGE]?.tags ?? {}).some((t) => t.pusher === 'ada'),
    ),
  ],
  solution: [
    { hub: { type: 'hub-create-token', name: 'github-actions-token', scope: 'read-write' } },
    { github: { type: 'set-secret', repo: ADA_REPO, name: 'DOCKERHUB_USERNAME', value: 'ada' } },
    { github: (s) => ({ type: 'set-secret', repo: ADA_REPO, name: 'DOCKERHUB_TOKEN', value: writeToken(s)!.value }) },
    { edit: WORKFLOW_PATH, content: CI_PIPELINE },
    `git add ${WORKFLOW_PATH}`,
    'git commit -m "ci: build and push the image with credentials from secrets"',
    { command: (s) => `docker login -u ada -p ${writeToken(s)!.value}` },
    'docker tag weather-cleaner ada/weather-cleaner:0.1',
    'docker push ada/weather-cleaner:0.1',
  ],
}

// ---- 2. The full pipeline ----

const job = (run: WorkflowRun, id: string) => run.jobs.find((j) => j.id === id)
const studentPr = (s: MissionState) => s.world.github.pulls.find((p) => p.repo === ADA_REPO && p.author === 'ada')

const fullPipeline: Mission = {
  id: 'cicd-2-full-pipeline',
  chapter: 'cicd',
  title: 'The full pipeline',
  machine: 'you',
  student: 'ada',
  // Secrets are in place and main is protected: changes need a pull request with green checks.
  start: () =>
    cicdProject([
      { hub: { type: 'hub-create-token', name: 'github-actions-token', scope: 'read-write' } },
      { github: { type: 'set-secret', repo: ADA_REPO, name: 'DOCKERHUB_USERNAME', value: 'ada' } },
      { github: (s) => ({ type: 'set-secret', repo: ADA_REPO, name: 'DOCKERHUB_TOKEN', value: writeToken(s)!.value }) },
      { github: { type: 'protect-branch', repo: ADA_REPO, branch: 'main', rules: { requirePullRequest: true, requiredApprovals: 0, requireChecks: true } } },
    ]),
  goals: [
    goal('gate', 'Add a build-and-push job that needs both test and lint-and-format', (s) =>
      s.world.github.runs.some((r) => r.repo === ADA_REPO && ['test', 'lint-and-format'].every((n) => job(r, 'build-and-push')?.needs.includes(n))),
    ),
    goal('pr', 'Get it through a pull request with green checks', (s) => {
      const pr = studentPr(s)
      const runs = s.world.github.runs.filter((r) => r.event === 'pull_request' && r.pr === pr?.number)
      return pr?.state === 'merged' && runs.at(-1)?.conclusion === 'success'
    }),
    goal('published', 'See main build and publish weather-cleaner:latest', (s) => {
      const run = s.world.github.runs.filter((r) => r.repo === ADA_REPO && r.event === 'push' && r.branch === 'main').at(-1)
      return !!run && job(run, 'build-and-push')?.conclusion === 'success' && !!hubTag(s, 'latest')
    }),
    goal('pull', 'Pull the published image and run it', (s) => ran(s, /^\s*docker (pull|run)\b.*ada\/weather-cleaner/) && !!hubTag(s, 'latest')),
  ],
  solution: [
    `git switch -c ${BRANCH}`,
    { edit: WORKFLOW_PATH, content: CI_PIPELINE },
    'git commit -am "ci: build and push the Docker image after the checks pass"',
    `git push -u origin ${BRANCH}`,
    {
      github: { type: 'open-pr', repo: ADA_REPO, base: 'main', head: { repo: ADA_REPO, branch: BRANCH }, title: 'Build and push the Docker image', body: 'Publishes ada/weather-cleaner:latest from main.' },
    },
    { github: { type: 'merge-pr', repo: ADA_REPO, number: 1, method: 'merge' } },
    'git switch main',
    'git pull',
    'docker pull ada/weather-cleaner',
    `docker run --rm -v "$(pwd)/data:/app/data" ada/weather-cleaner`,
  ],
}

export const CHAPTER6: Mission[] = [secretsMission, fullPipeline]
