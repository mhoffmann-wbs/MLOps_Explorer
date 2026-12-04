// Chapter 5, Docker: a first image, the layer cache, volumes and containers, .dockerignore, multi-stage and compose.
import { resolveImage } from '../docker'
import { DOCKER_COMPOSE, DOCKERFILE, DOCKERFILE_COPY_FIRST, DOCKERFILE_FAT, DOCKERFILE_MULTISTAGE, DOCKERIGNORE } from '../project/docker'
import type { Container, Image } from '../types'
import { QUALITY_DONE } from './chapter4'
import { goal, laptop, prepare, PROJECT_ROOT, ran } from './runner'
import type { CommandRecord, Mission, MissionState, Step } from './types'

const you = (s: MissionState) => s.world.machines.you
const file = (s: MissionState, rel: string) => you(s).files[`${PROJECT_ROOT}/${rel}`]
const image = (s: MissionState, ref: string): Image | undefined => resolveImage(you(s), ref)
const containers = (s: MissionState): Container[] => you(s).docker?.containers ?? []
const usesImage = (s: MissionState, c: Container, ref: string) => image(s, ref)?.id === c.image

/** Docker builds the student ran (successful ones unless `anyExit`), oldest first. */
const builds = (s: MissionState, anyExit = false): CommandRecord[] =>
  s.history.filter((c) => /^\s*docker (buildx )?build\b/.test(c.line) && (anyExit || c.exitCode === 0))
/** Did this build output rebuild (not take from cache) an instruction matching `instruction`? */
const rebuilt = (b: CommandRecord, instruction: RegExp) =>
  b.output.split('\n').some((l) => /^ => \[[\w-]*\s?\d+\/\d+\] /.test(l) && instruction.test(l))
const cached = (b: CommandRecord, instruction: RegExp) => b.output.split('\n').some((l) => /^ => CACHED \[/.test(l) && instruction.test(l))
const PIP = /RUN pip install/

/** Your laptop with the Chapter 3 project, Docker Desktop installed. `steps` run on top (e.g. starting Docker, a first build). */
const project = (steps: Step[] = []): MissionState => prepare(laptop(), 'you', [...QUALITY_DONE, ...steps])
const BUILT: Step[] = [{ edit: 'Dockerfile', content: DOCKERFILE }, 'open -a Docker', 'docker build -t weather-cleaner .']

// ---- 1. First image ----

const firstImage: Mission = {
  id: 'docker-1-first-image',
  chapter: 'docker',
  title: 'First image',
  machine: 'you',
  start: () => project(),
  goals: [
    goal('dockerfile', 'Write a Dockerfile: base image, requirements, code and a default command', (s) => {
      const df = file(s, 'Dockerfile') ?? ''
      return /^FROM python/m.test(df) && /^RUN pip install/m.test(df) && /^COPY /m.test(df) && /^CMD /m.test(df)
    }),
    goal('daemon', 'Start Docker Desktop', (s) => !!you(s).docker?.running),
    goal('build', 'Build an image called weather-cleaner', (s) => !!image(s, 'weather-cleaner')),
    goal('run', 'Run a container from it that finishes successfully', (s) =>
      containers(s).some((c) => usesImage(s, c, 'weather-cleaner') && c.status === 'exited' && c.exitCode === 0),
    ),
  ],
  solution: [
    { edit: 'Dockerfile', content: DOCKERFILE },
    'docker build -t weather-cleaner .',
    'open -a Docker',
    'docker build -t weather-cleaner .',
    'docker images',
    'docker run weather-cleaner',
    'docker ps -a',
  ],
}

// ---- 2. Layer cache ----

const layerCache: Mission = {
  id: 'docker-2-layer-cache',
  chapter: 'docker',
  title: 'Layer cache',
  machine: 'you',
  start: () => project(BUILT),
  goals: [
    goal('all-cached', 'Rebuild without changes: every layer comes from the cache', (s) =>
      builds(s).some((b) => cached(b, PIP) && !rebuilt(b, /RUN|COPY/)),
    ),
    goal('code', 'Change code and rebuild: the pip layer stays cached', (s) => builds(s).some((b) => cached(b, PIP) && rebuilt(b, /COPY src/))),
    goal('deps', 'Change requirements.txt and rebuild: the pip layer runs again', (s) =>
      builds(s).some((b) => rebuilt(b, /COPY requirements\.txt/) && rebuilt(b, PIP)),
    ),
    goal('trap', 'With COPY . . first, see two code-only changes both reinstall everything', (s) =>
      builds(s).filter((b) => rebuilt(b, /COPY \. \./) && rebuilt(b, PIP)).length >= 2,
    ),
    goal('restore', 'Put the fast order back and build again', (s) => {
      const df = file(s, 'Dockerfile') ?? ''
      const req = df.indexOf('COPY requirements.txt')
      const pip = df.indexOf('RUN pip install')
      const src = df.indexOf('COPY src/')
      const last = builds(s, true).at(-1)
      return req !== -1 && req < pip && pip < src && !df.includes('COPY . .') && !!last && last.exitCode === 0 && !rebuilt(last, /COPY \. \./)
    }),
  ],
  solution: [
    'docker build -t weather-cleaner .',
    { edit: 'src/clean.py', content: (t) => `# Cleans the club's raw sensor readings.\n${t}` },
    'docker build -t weather-cleaner .',
    { edit: 'requirements.txt', content: (t) => `${t}requests\n` },
    'docker build -t weather-cleaner .',
    { edit: 'Dockerfile', content: DOCKERFILE_COPY_FIRST },
    'docker build -t weather-cleaner .',
    { edit: 'src/clean.py', content: (t) => t.replace("# Cleans the club's raw sensor readings.", '# Cleans raw sensor readings.') },
    'docker build -t weather-cleaner .',
    { edit: 'src/forecast.py', content: (t) => `# Forecasts tomorrow's temperature.\n${t}` },
    'docker build -t weather-cleaner .',
    { edit: 'Dockerfile', content: DOCKERFILE },
    'docker build -t weather-cleaner .',
  ],
}

// ---- 3. Data in, data out ----

const dataInOut: Mission = {
  id: 'docker-3-data-in-out',
  chapter: 'docker',
  title: 'Data in, data out',
  machine: 'you',
  start: () => project(BUILT),
  goals: [
    goal('lost', 'Run the cleaner without a volume and look for its output on your laptop', (s) => {
      const i = s.history.findIndex((c) => /^\s*docker run\b/.test(c.line) && !/\s(-v|--volume)\b/.test(c.line) && /weather-cleaner\s*$/.test(c.line) && c.exitCode === 0)
      return i !== -1 && s.history.slice(i + 1).some((c) => c.machine === 'you' && /^\s*ls\b.*data/.test(c.line))
    }),
    goal('volume', 'Mount the data folder so the cleaned CSV lands on your laptop', (s) => file(s, 'data/clean_readings.csv') !== undefined),
    goal('override', 'Override the default command to run the forecast in a container', (s) =>
      ran(s, /^\s*docker run\b.*\bforecast\.py\b/, { output: /Tomorrow at ST01/ }),
    ),
    goal('cleanup', 'Clean up stopped containers (and see why rmi refuses while they exist)', (s) =>
      ran(s, /^\s*docker (rm|container prune|system prune)\b/) && !containers(s).some((c) => c.status === 'exited'),
    ),
    goal('shell', 'Open a shell inside a container, look around, exit', (s) => {
      const i = s.history.findIndex((c) => /^\s*docker (run|exec)\b.*-(it|ti)\b/.test(c.line) && c.exitCode === 0)
      return i !== -1 && s.history.slice(i + 1).some((c) => /^\s*exit\b/.test(c.line)) && !you(s).attached
    }),
  ],
  solution: [
    'docker run weather-cleaner',
    'ls data',
    'docker run -v "$(pwd)/data:/app/data" weather-cleaner',
    'ls data',
    'docker run --rm -v "$(pwd)/data:/app/data" weather-cleaner python src/forecast.py --station ST01',
    'docker ps -a',
    'docker rmi weather-cleaner',
    'docker container prune',
    'docker run -it --rm weather-cleaner /bin/sh',
    'pwd',
    'ls',
    'ls data',
    'exit',
  ],
}

// ---- 4. Slim & composed ----

const hasEnvFile = (img: Image | undefined) => !!img && img.layers.some((l) => Object.entries(l.files).some(([p, c]) => p.endsWith('/.env') && c !== null))

const slimComposed: Mission = {
  id: 'docker-4-slim-composed',
  chapter: 'docker',
  title: 'Slim & composed',
  machine: 'you',
  // The lazy Dockerfile (COPY . .) without a .dockerignore: the API key in .env ends up in the image.
  start: () => project([{ edit: 'Dockerfile', content: DOCKERFILE_COPY_FIRST }, 'open -a Docker', 'docker build -t weather-cleaner .']),
  goals: [
    goal('ignore', 'Keep .env (and other clutter) out of the image with .dockerignore', (s) =>
      /^\.env\s*$/m.test(file(s, '.dockerignore') ?? '') && !!image(s, 'weather-cleaner') && !hasEnvFile(image(s, 'weather-cleaner')),
    ),
    goal('sizes', 'Build a single-stage image on python:3.11 and a multi-stage one, and compare their sizes', (s) => {
      const slim = image(s, 'weather-cleaner:slim')
      const fat = Object.values(you(s).docker?.images ?? {}).find((i) => i.tags.some((t) => t.startsWith('weather-cleaner')) && i.size > 900_000_000)
      return !!slim && !!fat && slim.size * 2 < fat.size && /COPY --from=/.test(file(s, 'Dockerfile') ?? '')
    }),
    goal('compose', 'Run it with docker compose, then take it down again', (s) => {
      const up = s.history.findIndex((c) => /^\s*docker[ -]compose up\b/.test(c.line) && c.exitCode === 0)
      return up !== -1 && s.history.slice(up + 1).some((c) => /^\s*docker[ -]compose down\b/.test(c.line) && c.exitCode === 0)
    }),
  ],
  solution: [
    'docker run --rm weather-cleaner ls -a',
    { edit: '.dockerignore', content: DOCKERIGNORE },
    'docker build -t weather-cleaner .',
    'docker run --rm weather-cleaner ls -a',
    { edit: 'Dockerfile', content: DOCKERFILE_FAT },
    'docker build -t weather-cleaner:fat .',
    { edit: 'Dockerfile', content: DOCKERFILE_MULTISTAGE },
    'docker build -t weather-cleaner:slim .',
    'docker images',
    { edit: 'docker-compose.yml', content: DOCKER_COMPOSE },
    'docker compose up',
    'docker compose ps -a',
    'docker compose down',
  ],
}

export const CHAPTER5: Mission[] = [firstImage, layerCache, dataInOut, slimComposed]
