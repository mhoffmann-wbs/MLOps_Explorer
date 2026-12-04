import { describe, expect, it } from 'vitest'
import { CLEAN_PY, DOT_ENV, FORECAST_PY, GITIGNORE, PROJECT_DIR, RAW_READINGS, README, REQUIREMENTS, TEST_CLEAN_PY, inProject } from '../project/files'
import { DOCKERFILE, DOCKERFILE_COPY_FIRST, DOCKERFILE_FAT, DOCKERFILE_MULTISTAGE, DOCKERIGNORE, DOCKER_COMPOSE } from '../project/docker'
import { Session } from '../testkit'
import { createMachine, createWorld, exec, prompt } from '../world'
import { engineOf, imageRows, resolveImage } from '.'
import { produce } from 'immer'

const PROJECT: Record<string, string> = {
  'README.md': README,
  'requirements.txt': REQUIREMENTS,
  '.env': DOT_ENV,
  '.gitignore': GITIGNORE,
  'data/raw_readings.csv': RAW_READINGS,
  'src/clean.py': CLEAN_PY.good,
  'src/forecast.py': FORECAST_PY,
  'tests/test_clean.py': TEST_CLEAN_PY,
  Dockerfile: DOCKERFILE,
}

/** A laptop in the project folder with the Docker files, Docker Desktop not started yet. */
function laptop(extra: Record<string, string> = {}): Session {
  const machine = createMachine({ id: 'you', label: 'Your laptop', files: inProject({ ...PROJECT, ...extra }), cwd: PROJECT_DIR, globalConfig: { 'user.name': 'Ada Lovelace', 'user.email': 'ada@example.com' } })
  return new Session(createWorld([machine]))
}

/** Same, with the daemon running. */
function running(extra: Record<string, string> = {}): Session {
  const s = laptop(extra)
  s.ok('open -a Docker')
  return s
}

const lines = (text: string) => text.split('\n')

describe('daemon', () => {
  it('refuses every command while Docker Desktop is not running', () => {
    const s = laptop()
    expect(s.fails('docker ps')).toContain('Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?')
    expect(s.fails('docker build -t weather-cleaner .')).toContain('Cannot connect to the Docker daemon')
    expect(s.ok('docker --version')).toMatch(/^Docker version \d+\.\d+\.\d+, build /)
  })

  it('starts with `open -a Docker`, and other apps are not found', () => {
    const s = laptop()
    s.ok('open -a Docker')
    expect(s.ok('docker ps')).toContain('CONTAINER ID')
    expect(s.fails('open -a Slack')).toContain("Unable to find application named 'Slack'")
    s.edit('notes.txt', 'hi')
    expect(s.ok('open notes.txt')).toContain('opened notes.txt')
  })
})

describe('build', () => {
  it('prints BuildKit-style progress, lists the image and pulls the base on first use', () => {
    const s = running()
    const out = s.ok('docker build -t weather-cleaner .')
    expect(out).toMatch(/^\[\+\] Building [\d.]+s \(\d+\/\d+\) FINISHED/)
    expect(out).toContain('[internal] load build definition from Dockerfile')
    expect(out).toContain('[1/6] FROM docker.io/library/python:3.11-slim@sha256:')
    expect(out).toContain('[2/6] WORKDIR /app')
    expect(out).toMatch(/\[4\/6\] RUN pip install --no-cache-dir -r requirements.txt\s+\d+\.\ds/)
    expect(out).toContain('transferring context:')
    expect(out).toContain('naming to docker.io/library/weather-cleaner:latest')
    const images = s.ok('docker images')
    expect(lines(images)[0]).toMatch(/^REPOSITORY\s+TAG\s+IMAGE ID\s+CREATED\s+SIZE$/)
    expect(images).toMatch(/weather-cleaner\s+latest\s+[0-9a-f]{12}\s+/)
    expect(images).toMatch(/python\s+3\.11-slim\s+[0-9a-f]{12}\s+.*131MB/)
    const size = engineOf(s.machine).lastBuild!
    expect(size.ok).toBe(true)
    expect(size.steps.map((x) => x.status)).toEqual(['built', 'built', 'built', 'built', 'built', 'built', 'built'])
  })

  it('fails like BuildKit: typo in a requirement, unknown instruction, missing file, missing Dockerfile', () => {
    const s = running({ 'requirements.txt': 'panda\n' })
    const out = s.fails('docker build -t weather-cleaner .')
    expect(out).toContain('ERROR [4/6] RUN pip install --no-cache-dir -r requirements.txt')
    expect(out).toContain('ERROR: Could not find a version that satisfies the requirement panda')
    expect(out).toContain('ERROR: failed to solve: process "/bin/sh -c pip install --no-cache-dir -r requirements.txt" did not complete successfully: exit code: 1')
    expect(out).toContain('>>> RUN pip install')
    expect(engineOf(s.machine).lastBuild).toMatchObject({ ok: false })
    expect(imageRows(s.machine).some((r) => r.repository === 'weather-cleaner')).toBe(false)

    const t = running({ Dockerfile: DOCKERFILE.replace('COPY requirements', 'COPPY requirements') })
    expect(t.fails('docker build -t x .')).toContain('ERROR: failed to solve: dockerfile parse error on line 3: unknown instruction: COPPY')

    const u = running()
    u.ok('rm requirements.txt')
    expect(u.fails('docker build -t x .')).toContain('failed to compute cache key: "/requirements.txt": not found')

    const v = running()
    v.ok('rm Dockerfile')
    expect(v.fails('docker build -t x .')).toContain('failed to read dockerfile: open Dockerfile: no such file or directory')
    expect(v.fails('docker build -t x -f Dockerfile.dev .')).toContain('open Dockerfile.dev: no such file or directory')
  })

  it('reports real-but-unsimulated instructions and unknown bases', () => {
    const s = running({ Dockerfile: DOCKERFILE.replace('WORKDIR /app', 'WORKDIR /app\nHEALTHCHECK CMD true') })
    expect(s.ok('docker build -t x .')).toContain('HEALTHCHECK (line 3) is not supported in this simulation')
    const t = running({ Dockerfile: DOCKERFILE.replace('python:3.11-slim', 'nonexistent-thing') })
    expect(t.fails('docker build -t x .')).toContain('pull access denied')
    const u = running({ Dockerfile: DOCKERFILE.replace('3.11-slim', '9.9') })
    expect(u.fails('docker build -t x .')).toContain('python:9.9')
  })
})

describe('layer cache', () => {
  const step = (out: string, n: number) => lines(out).find((l) => l.includes(`[${n}/6]`)) ?? ''
  const cached = (out: string, n: number) => step(out, n).includes('CACHED')

  it('rebuilds nothing when nothing changed, and everything with --no-cache', () => {
    const s = running()
    s.ok('docker build -t weather-cleaner .')
    const id = resolveImage(s.machine, 'weather-cleaner')!.id
    const again = s.ok('docker build -t weather-cleaner .')
    for (let n = 1; n <= 6; n++) expect(cached(again, n)).toBe(true)
    expect(resolveImage(s.machine, 'weather-cleaner')!.id).toBe(id)
    expect(engineOf(s.machine).lastBuild!.steps.every((x) => x.status === 'cached')).toBe(true)
    const fresh = s.ok('docker build --no-cache -t weather-cleaner .')
    for (let n = 2; n <= 6; n++) expect(cached(fresh, n)).toBe(false)
  })

  it('a code change rebuilds only COPY src and what follows; pip stays cached', () => {
    const s = running()
    s.ok('docker build -t weather-cleaner .')
    s.edit('src/clean.py', CLEAN_PY.good + '\n# tweak\n')
    const out = s.ok('docker build -t weather-cleaner .')
    expect([1, 2, 3, 4].map((n) => cached(out, n))).toEqual([true, true, true, true])
    expect([5, 6].map((n) => cached(out, n))).toEqual([false, false])
    expect(engineOf(s.machine).lastBuild!.steps.map((x) => x.status)).toEqual(['cached', 'cached', 'cached', 'cached', 'built', 'built', 'built'])
  })

  it('a requirements change rebuilds the pip layer (and the COPY before it)', () => {
    const s = running()
    s.ok('docker build -t weather-cleaner .')
    s.edit('requirements.txt', 'pandas\nrequests\n')
    const out = s.ok('docker build -t weather-cleaner .')
    expect([1, 2].map((n) => cached(out, n))).toEqual([true, true])
    expect([3, 4, 5, 6].map((n) => cached(out, n))).toEqual([false, false, false, false])
  })

  it('copying everything first makes a code change reinstall the dependencies', () => {
    const s = running({ Dockerfile: DOCKERFILE_COPY_FIRST })
    s.ok('docker build -t weather-cleaner .')
    s.edit('src/clean.py', CLEAN_PY.good + '\n# tweak\n')
    const out = s.ok('docker build -t weather-cleaner .')
    const stepOf = (text: string) => lines(out).find((l) => l.includes(text)) ?? ''
    expect(stepOf('WORKDIR /app')).toContain('CACHED')
    expect(stepOf('COPY . .')).not.toContain('CACHED')
    expect(stepOf('RUN pip install')).not.toContain('CACHED')
  })

  it('moves tags: a rebuilt image takes the tag and the old one becomes <none>', () => {
    const s = running()
    s.ok('docker build -t weather-cleaner .')
    const first = resolveImage(s.machine, 'weather-cleaner')!.id
    s.edit('src/clean.py', CLEAN_PY.good + '\n# tweak\n')
    s.ok('docker build -t weather-cleaner .')
    expect(resolveImage(s.machine, 'weather-cleaner')!.id).not.toBe(first)
    expect(s.ok('docker images')).toMatch(/<none>\s+<none>\s+/)
    expect(resolveImage(s.machine, first.slice(7, 19))!.tags).toEqual([])
  })

  it('passes build args and lets ARG values change the cache key', () => {
    const df = 'FROM python:3.11-slim\nARG STAGE=dev\nENV APP_STAGE=$STAGE\nWORKDIR /app\nCMD ["cat", "/etc/os-release"]\n'
    const s = running({ Dockerfile: df })
    s.ok('docker build -t a .')
    s.ok('docker build -t a --build-arg STAGE=prod .')
    expect(engineOf(s.machine).lastBuild!.steps.some((x) => x.status === 'built' && x.instruction.startsWith('ENV'))).toBe(true)
    expect(s.ok('docker build -t a --build-arg NOPE=1 .')).toContain('[Warning] One or more build-args [NOPE] were not consumed')
  })
})

describe('.dockerignore', () => {
  const ctxSize = (s: Session) => engineOf(s.machine).lastBuild!.contextSize

  it('shrinks the build context and keeps .env out of the image', () => {
    const open = running({ Dockerfile: DOCKERFILE_COPY_FIRST })
    open.ok('docker build -t leaky .')
    expect(open.ok('docker run --rm leaky cat .env')).toContain('WEATHER_API_KEY')

    const closed = running({ Dockerfile: DOCKERFILE_COPY_FIRST, '.dockerignore': DOCKERIGNORE.replace('Dockerfile\n', '') })
    const out = closed.ok('docker build -t safe .')
    expect(ctxSize(closed)).toBeLessThan(ctxSize(open))
    expect(out).toContain('transferring context:')
    expect(closed.fails('docker run --rm safe cat .env')).toContain('No such file or directory')
    expect(closed.ok('docker run --rm safe ls')).not.toContain('tests')
  })

  it('supports ** patterns and ! exceptions', () => {
    const s = running({ Dockerfile: 'FROM python:3.11-slim\nWORKDIR /app\nCOPY . .\nCMD ["ls"]\n', '.dockerignore': '**/*.csv\n!data/raw_readings.csv\n*.md\n', 'data/extra/other.csv': 'a,b\n' })
    s.ok('docker build -t globs .')
    expect(s.ok('docker run --rm globs ls data')).toContain('raw_readings.csv')
    expect(s.ok('docker run --rm globs ls data')).not.toContain('extra')
    expect(s.ok('docker run --rm globs ls')).not.toContain('README.md')
  })

  it('counts the repository history that `.git` would add to the context', () => {
    const s = running()
    s.ok('git init')
    s.ok('git add .')
    s.ok('git commit -m "first"')
    s.ok('docker build -t withgit .')
    const withGit = ctxSize(s)
    s.edit('.dockerignore', '.git\n')
    s.ok('docker build -t withgit .')
    expect(ctxSize(s)).toBeLessThan(withGit)
  })
})

describe('multi-stage builds', () => {
  it('ships only the final stage: much smaller than one stage on the full image', () => {
    const fat = running({ Dockerfile: DOCKERFILE_FAT })
    fat.ok('docker build -t fat .')
    const slim = running({ Dockerfile: DOCKERFILE_MULTISTAGE })
    const out = slim.ok('docker build -t slim .')
    expect(out).toContain('[builder 2/4] WORKDIR /install')
    expect(out).toContain('[stage-1 2/5] WORKDIR /app')
    expect(out).toContain('COPY --from=builder /install /usr/local')
    const size = (s: Session, ref: string) => resolveImage(s.machine, ref)!.size
    expect(size(slim, 'slim')).toBeLessThan(size(fat, 'fat') / 3)
    // The packages made it across, so the image runs.
    expect(slim.ok('docker run --rm slim')).toContain('wrote 9 rows')
    expect(slim.ok('docker images')).toMatch(/python\s+3\.11\s+/)
  })

  it('builds only up to --target and skips the rest', () => {
    const s = running({ Dockerfile: DOCKERFILE_MULTISTAGE })
    s.ok('docker build --target builder -t only-builder .')
    expect(engineOf(s.machine).lastBuild!.steps.filter((x) => x.status === 'skipped').length).toBeGreaterThan(0)
    expect(s.fails('docker build --target nope -t x .')).toContain('target stage "nope" could not be found')
  })

  it('a stage without the packages fails at runtime like the real thing', () => {
    const broken = DOCKERFILE_MULTISTAGE.replace('COPY --from=builder /install /usr/local\n', '')
    const s = running({ Dockerfile: broken })
    s.ok('docker build -t broken .')
    expect(s.fails('docker run --rm broken')).toContain("No module named 'pandas'")
  })
})

describe('containers', () => {
  it('keeps the output inside the exited container, unless a bind mount brings it home', () => {
    const s = running()
    s.ok('docker build -t weather-cleaner .')
    expect(s.ok('docker run weather-cleaner')).toContain('wrote 9 rows to data/clean_readings.csv')
    expect(s.file('data/clean_readings.csv')).toBeUndefined()
    expect(s.ok('docker run -v "$(pwd)/data:/app/data" weather-cleaner')).toContain('wrote 9 rows')
    const csv = s.file('data/clean_readings.csv')!
    expect(csv.split('\n')[0]).toBe('station_id,timestamp,temperature,unit,humidity')
    // The bind mount hides the image's own data/ folder and shows the host's.
    expect(s.ok('docker run --rm -v "$(pwd)/data:/app/data" weather-cleaner ls data')).toContain('clean_readings.csv')
  })

  it('overrides the default command by appending a new one', () => {
    const s = running()
    s.ok('docker build -t weather-cleaner .')
    s.edit('data/new.csv', RAW_READINGS.replace('ST03', 'ST09'))
    s.ok('docker run -v "$(pwd)/data:/app/data" weather-cleaner python src/clean.py --input data/new.csv --output data/new_clean.csv')
    expect(s.file('data/new_clean.csv')).toContain('ST09')
    expect(s.ok('docker run --rm weather-cleaner python --version')).toContain('Python 3.')
    expect(s.fails('docker run --rm weather-cleaner python src/clean.py --input data/missing.csv')).toContain('FileNotFoundError')
  })

  it('a bug in the code fails in the container too: tool results come from the files', () => {
    const s = running({ 'src/clean.py': CLEAN_PY.buggyConversion })
    s.ok('docker build -t weather-cleaner .')
    s.ok('docker run -v "$(pwd)/data:/app/data" weather-cleaner')
    expect(s.file('data/clean_readings.csv')).toContain('ST02,2026-03-01 06:00,13.68')
  })

  it('--rm removes the container once it exits', () => {
    const s = running()
    s.ok('docker build -t weather-cleaner .')
    s.ok('docker run --rm weather-cleaner')
    expect(s.ok('docker ps -a').trim().split('\n')).toHaveLength(1)
    s.ok('docker run --name keep weather-cleaner')
    expect(s.ok('docker ps -a')).toContain('keep')
    expect(s.fails('docker run --name keep weather-cleaner')).toContain('The container name "/keep" is already in use')
  })

  it('docker ps columns, rm, rmi conflict, and prune', () => {
    const s = running()
    s.ok('docker build -t weather-cleaner .')
    s.ok('docker run --name first weather-cleaner')
    expect(s.ok('docker ps').trim().split('\n')).toHaveLength(1)
    const all = s.ok('docker ps -a')
    expect(lines(all)[0]).toMatch(/^CONTAINER ID\s+IMAGE\s+COMMAND\s+CREATED\s+STATUS\s+PORTS\s+NAMES$/)
    expect(all).toMatch(/Exited \(0\) .* ago\s+first$/)
    const id = lines(all)[1].slice(0, 12)
    const imageId = resolveImage(s.machine, 'weather-cleaner')!.id.slice(7, 19)
    expect(s.fails('docker rmi weather-cleaner')).toBe(`Error response from daemon: conflict: unable to remove repository reference "weather-cleaner" (must force) - container ${id} is using its referenced image ${imageId}`)
    expect(s.ok('docker logs first')).toContain('wrote 9 rows')
    expect(s.ok('docker rm first')).toBe('first')
    expect(s.ok('docker rmi weather-cleaner')).toMatch(/^Untagged: weather-cleaner:latest\nDeleted: sha256:[0-9a-f]{64}$/)
    expect(s.fails('docker rm nothing')).toContain('No such container: nothing')
    s.ok('docker run python:3.11-slim python --version')
    expect(s.ok('docker system prune -f')).toContain('Total reclaimed space')
    expect(s.ok('docker ps -a').trim().split('\n')).toHaveLength(1)
    expect(s.ok('docker images')).toContain('python')
    s.ok('docker system prune -a -f')
    expect(s.ok('docker images').trim().split('\n')).toHaveLength(1)
    // The build cache survives rmi and a plain prune, but not `prune -a`.
    expect(engineOf(s.machine).cache).toEqual({})
  })

  it('keeps the build cache across rmi: the rebuild is all CACHED', () => {
    const s = running()
    s.ok('docker build -t weather-cleaner .')
    s.ok('docker rmi weather-cleaner')
    expect(s.ok('docker build -t weather-cleaner .')).toContain('CACHED [4/6] RUN pip install')
    s.ok('docker rmi weather-cleaner')
    s.ok('docker builder prune -f')
    expect(s.ok('docker build -t weather-cleaner .')).not.toContain('CACHED [4/6]')
  })

  it('docker rm -f stops a running container; docker stop gives exit 137', () => {
    const s = running()
    s.ok('docker run -d --name sleeper python:3.11-slim sleep infinity')
    expect(s.ok('docker ps')).toMatch(/Up .*\s+sleeper$/)
    expect(s.fails('docker rm sleeper')).toContain('container is running: stop the container before removing or force remove')
    s.ok('docker stop sleeper')
    expect(s.ok('docker ps -a')).toContain('Exited (137)')
    s.ok('docker start sleeper')
    expect(s.ok('docker rm -f sleeper')).toBe('sleeper')
  })

  it('docker exec runs inside a running container', () => {
    const s = running()
    s.ok('docker build -t weather-cleaner .')
    s.ok('docker run -d --name box weather-cleaner sleep infinity')
    expect(s.ok('docker exec box ls /app')).toContain('requirements.txt')
    expect(s.ok('docker exec -w /app/src box pwd')).toBe('/app/src')
    expect(s.fails('docker exec box nonsense')).toContain('executable file not found in $PATH')
    s.ok('docker stop box')
    expect(s.fails('docker exec box ls')).toContain('is not running')
  })

  it('named volumes persist across containers', () => {
    const s = running()
    s.ok('docker build -t weather-cleaner .')
    s.ok('docker run --rm -v weather-data:/app/data weather-cleaner')
    expect(s.ok('docker volume ls')).toMatch(/local\s+weather-data/)
    expect(s.ok('docker run --rm -v weather-data:/app/data weather-cleaner ls data')).toContain('clean_readings.csv')
    expect(s.fails('docker run -v ./data:/app/data weather-cleaner')).toContain('includes invalid characters for a local volume name')
    expect(s.ok('docker volume rm weather-data')).toBe('weather-data')
  })

  it('refuses unknown images and registry-less pulls', () => {
    const s = running()
    expect(s.fails('docker run nobody/nothing')).toContain("pull access denied for nobody/nothing, repository does not exist or may require 'docker login'")
    expect(s.fails('docker pull python:9.9')).toContain('manifest for python:9.9 not found')
    expect(s.ok('docker run --rm alpine cat /etc/os-release')).toContain('Alpine Linux')
  })
})

describe('interactive shell', () => {
  it('-it sh attaches: ls, pwd, python run inside; no git or docker; exit detaches', () => {
    const s = running()
    s.ok('docker build -t weather-cleaner .')
    expect(prompt(s.machine)).toBe('you@laptop weather-cleaner %')
    s.ok('docker run -it --name shell weather-cleaner /bin/sh')
    expect(prompt(s.machine)).toMatch(/^root@[0-9a-f]{12}:\/app#$/)
    expect(s.ok('pwd')).toBe('/app')
    expect(s.ok('ls')).toContain('requirements.txt')
    expect(s.ok('cd src')).toBe('')
    expect(s.ok('pwd')).toBe('/app/src')
    expect(s.ok('cat /etc/os-release')).toContain('Debian')
    expect(s.fails('git status')).toBe('sh: 1: git: not found')
    expect(s.fails('docker ps')).toBe('sh: 1: docker: not found')
    s.ok('touch /app/scratch.txt')
    expect(s.machine.files['/home/you/weather-cleaner/scratch.txt']).toBeUndefined()
    s.ok('exit')
    expect(prompt(s.machine)).toBe('you@laptop weather-cleaner %')
    expect(s.ok('docker ps -a')).toMatch(/Exited \(0\).*shell/)
    s.ok('docker run -it --rm weather-cleaner /bin/sh')
    s.ok('exit')
    expect(s.ok('docker ps -a').trim().split('\n')).toHaveLength(2)
  })

  it('without -it a shell exits at once, silently', () => {
    const s = running()
    s.ok('docker build -t weather-cleaner .')
    expect(s.ok('docker run weather-cleaner /bin/sh')).toBe('')
    expect(s.machine.attached).toBeUndefined()
  })

  it('docker exec -it attaches to a running container and exit leaves it running', () => {
    const s = running()
    s.ok('docker run -d --name box python:3.11-slim sleep infinity')
    s.ok('docker exec -it box bash')
    expect(prompt(s.machine)).toMatch(/^root@[0-9a-f]{12}:\/#$/)
    s.ok('pip list')
    s.ok('exit')
    expect(s.ok('docker ps')).toContain('box')
  })

  it('writes through a bind mount reach the laptop while attached', () => {
    const s = running()
    s.ok('docker build -t weather-cleaner .')
    s.ok('docker run -it --rm -v "$(pwd)/data:/app/data" weather-cleaner sh')
    s.ok('python src/clean.py --input data/raw_readings.csv --output data/shell_out.csv')
    expect(s.machine.files['/home/you/weather-cleaner/data/shell_out.csv']).toBeDefined()
    s.ok('exit')
  })
})

describe('compose', () => {
  const composed = (extra: Record<string, string> = {}) => running({ 'docker-compose.yml': DOCKER_COMPOSE, 'src/forecast.py': FORECAST_PY, ...extra })

  it('up builds, starts in dependency order and streams the logs; ps and down follow', () => {
    const s = composed()
    const out = s.ok('docker compose up')
    expect(out).toContain('[+] Running 3/3')
    expect(out).toContain('✔ Network weather-cleaner_default')
    expect(out).toMatch(/✔ Container weather-cleaner-cleaner-1\s+Started/)
    expect(out.indexOf('weather-cleaner-cleaner-1  ')).toBeLessThan(out.indexOf('weather-cleaner-forecast-1  '))
    expect(out).toMatch(/weather-cleaner-forecast-1\s+\| Tomorrow at ST01: [\d.]+ °C/)
    expect(out).toContain('weather-cleaner-cleaner-1 exited with code 0')
    expect(s.file('data/clean_readings.csv')).toBeDefined()
    expect(s.ok('docker compose ps')).toMatch(/^NAME\s+IMAGE\s+COMMAND\s+SERVICE\s+CREATED\s+STATUS\s+PORTS$/)
    expect(s.ok('docker compose ps -a')).toContain('weather-cleaner-forecast-1')
    expect(s.ok('docker compose logs forecast')).toContain('Tomorrow at ST01')
    const down = s.ok('docker compose down')
    expect(down).toContain('Container weather-cleaner-cleaner-1')
    expect(down).toContain('Network weather-cleaner_default')
    expect(s.ok('docker ps -a').trim().split('\n')).toHaveLength(1)
  })

  it('up -d detaches, a second up reuses containers, --build rebuilds', () => {
    const s = composed()
    const out = s.ok('docker compose up -d')
    expect(out).not.toContain('Attaching')
    const second = s.ok('docker compose up -d')
    expect(second).toMatch(/Container weather-cleaner-cleaner-1\s+Started/)
    expect(s.ok('docker compose up -d --build')).toContain('[+] Building')
  })

  it('reports compose file problems', () => {
    expect(composed({ 'docker-compose.yml': 'services:\n  a:\n   image: x\n  b: [\n' }).fails('docker compose up')).toMatch(/yaml: line \d+/)
    expect(composed({ 'docker-compose.yml': 'services:\n  a:\n    volumes: []\n' }).fails('docker compose up')).toContain('has neither an image nor a build context')
    expect(composed({ 'docker-compose.yml': 'services:\n  a:\n    image: python:3.11-slim\n    depends_on: [b]\n' }).fails('docker compose up')).toContain('depends on undefined service "b"')
    expect(running().fails('docker compose up')).toContain('no configuration file provided')
  })

  it('compose run --rm runs a one-off service container', () => {
    const s = composed()
    expect(s.ok('docker compose run --rm cleaner python --version')).toContain('Python')
    expect(s.ok('docker ps -a').trim().split('\n')).toHaveLength(1)
  })
})

describe('registry', () => {
  /** A laptop with Docker running plus an account on the registry: Ada, with a read-write and a read-only token. */
  function withHub(): Session {
    const s = running()
    s.world = produce(s.world, (w) => {
      w.registry.users.ada = {
        login: 'ada',
        password: 'correct-horse',
        tokens: [
          { name: 'github-actions-token', value: 'dckr_pat_rw', scope: 'read-write', created: 0 },
          { name: 'look-only', value: 'dckr_pat_ro', scope: 'read', created: 0 },
        ],
      }
    })
    s.ok('docker build -t weather-cleaner .')
    return s
  }

  it('login: needs credentials, rejects a wrong password, accepts the password or a token', () => {
    const s = withHub()
    expect(s.fails('docker login')).toContain('-u <username> -p <password-or-access-token>')
    expect(s.fails('docker login -u ada -p nope')).toContain('unauthorized: incorrect username or password')
    const ok = s.ok('docker login -u ada -p correct-horse')
    expect(ok).toContain('WARNING! Using --password via the CLI is insecure. Use --password-stdin.')
    expect(ok).toContain('Login Succeeded')
    expect(engineOf(s.machine).auths['docker.io']).toBe('ada')
    s.ok('docker login -u ada -p dckr_pat_rw')
    expect(s.world.registry.users.ada.tokens[0].lastUsed).toBeDefined()
    expect(s.ok('docker logout')).toContain('Removing login credentials')
    expect(engineOf(s.machine).auths['docker.io']).toBeUndefined()
    expect(s.fails('docker login --password-stdin -u ada')).toContain('--password-stdin')
  })

  it('push is denied without a namespace or login, and with a read-only token', () => {
    const s = withHub()
    const lib = s.fails('docker push weather-cleaner')
    expect(lib).toContain('The push refers to repository [docker.io/library/weather-cleaner]')
    expect(lib).toContain('denied: requested access to the resource is denied')
    s.ok('docker tag weather-cleaner ada/weather-cleaner:1.0')
    expect(s.fails('docker push ada/weather-cleaner:1.0')).toContain('denied: requested access to the resource is denied')
    s.ok('docker login -u ada -p dckr_pat_ro')
    expect(s.fails('docker push ada/weather-cleaner:1.0')).toContain('denied')
    s.ok('docker login -u ada -p correct-horse')
    expect(s.fails('docker push other/weather-cleaner')).toContain('An image does not exist locally')
    s.ok('docker tag weather-cleaner other/weather-cleaner')
    expect(s.fails('docker push other/weather-cleaner')).toContain('denied')
  })

  it('tag + push creates the repository and records the tag; a second push says Layer already exists', () => {
    const s = withHub()
    s.ok('docker login -u ada -p dckr_pat_rw')
    s.ok('docker tag weather-cleaner ada/weather-cleaner')
    const out = s.ok('docker push ada/weather-cleaner')
    expect(out).toContain('Using default tag: latest')
    expect(out).toContain('The push refers to repository [docker.io/ada/weather-cleaner]')
    expect(out).toMatch(/^[0-9a-f]{12}: Pushed$/m)
    expect(out).toMatch(/^[0-9a-f]{12}: Layer already exists$/m)
    expect(out).toMatch(/latest: digest: sha256:[0-9a-f]{64} size: \d+/)
    const repo = s.world.registry.repos['ada/weather-cleaner']
    expect(repo).toMatchObject({ namespace: 'ada', name: 'weather-cleaner', private: false })
    expect(repo.tags.latest).toMatchObject({ pusher: 'ada' })
    const again = s.ok('docker push ada/weather-cleaner')
    expect(again).not.toContain('Pushed')
    expect(again).toContain('Layer already exists')
  })

  it('pulls on another machine, runs it, and private repositories need the owner login', () => {
    const s = withHub()
    s.ok('docker login -u ada -p dckr_pat_rw')
    s.ok('docker tag weather-cleaner ada/weather-cleaner:1.0')
    s.ok('docker push ada/weather-cleaner:1.0')
    const robin = createMachine({ id: 'robin', label: "Robin's laptop", user: 'robin' })
    s.world = produce(s.world, (w) => {
      w.machines.robin = robin
    })
    s.world = startEngineOn(s, 'robin')
    const r = new Session(s.world, 'robin')
    const pulled = r.ok('docker pull ada/weather-cleaner:1.0')
    expect(pulled).toContain('1.0: Pulling from ada/weather-cleaner')
    expect(pulled).toContain('Status: Downloaded newer image for ada/weather-cleaner:1.0')
    expect(r.ok('docker images')).toMatch(/ada\/weather-cleaner\s+1\.0/)
    expect(r.ok('docker pull ada/weather-cleaner:1.0')).toContain('Image is up to date')
    expect(r.fails('docker pull ada/weather-cleaner:2.0')).toContain('manifest for ada/weather-cleaner:2.0 not found')
    // docker run pulls automatically; the pulled image is the pushed one.
    const run = new Session(r.world, 'robin')
    run.ok('docker rmi ada/weather-cleaner:1.0')
    const out = run.ok('docker run --rm ada/weather-cleaner:1.0')
    expect(out).toContain("Unable to find image 'ada/weather-cleaner:1.0' locally")
    expect(out).toContain('wrote 9 rows')
    // Private repositories are invisible to everybody else.
    run.world = produce(run.world, (w) => {
      w.registry.repos['ada/weather-cleaner'].private = true
    })
    run.ok('docker rmi ada/weather-cleaner:1.0')
    expect(run.fails('docker pull ada/weather-cleaner:1.0')).toContain("pull access denied for ada/weather-cleaner, repository does not exist or may require 'docker login'")
  })
})

function startEngineOn(s: Session, id: string) {
  return produce(s.world, (w) => {
    w.machines[id].docker = { running: true, images: {}, containers: [], volumes: {}, cache: {}, auths: {} }
  })
}

describe('determinism and helpers for CI', () => {
  const script = ['docker build -t weather-cleaner .', 'docker run --name one weather-cleaner', 'docker images', 'docker ps -a', 'docker history weather-cleaner']

  it('the same inputs give the same ids, durations and output', () => {
    const outputs = [0, 1].map(() => {
      const s = running()
      return script.map((c) => s.run(c)).join('\n---\n')
    })
    expect(outputs[0]).toBe(outputs[1])
    expect(outputs[0]).toMatch(/[0-9a-f]{12}/)
  })

  it('runBuild / runLogin / runPush work on a runner machine whose engine is started by the caller', async () => {
    const { runBuild, runLogin, runPush, startEngine } = await import('.')
    const machine = createMachine({ id: 'runner', label: 'runner', user: 'runner', files: PROJECT, cwd: '' })
    let world = createWorld([machine])
    world = produce(world, (w) => {
      w.registry.users.ada = { login: 'ada', password: 'pw', tokens: [{ name: 't', value: 'dckr_pat_x', scope: 'read-write', created: 0 }] }
    })
    world = startEngine(world, 'runner')
    const built = runBuild(world, 'runner', { context: '/home/runner', dockerfile: '/home/runner/Dockerfile', dockerfileLabel: 'Dockerfile', tags: ['ada/weather-cleaner:latest'], noCache: false, buildArgs: {} })
    expect(built.ok).toBe(true)
    expect(built.log.map((l) => l.text).join('\n')).toContain('[4/6] RUN pip install')
    expect(runPush(built.world, 'runner', 'ada/weather-cleaner:latest').ok).toBe(false)
    const bad = runLogin(built.world, 'runner', 'ada', 'wrong')
    expect(bad.ok).toBe(false)
    const login = runLogin(built.world, 'runner', 'ada', 'dckr_pat_x')
    expect(login.ok).toBe(true)
    const pushed = runPush(login.world, 'runner', 'ada/weather-cleaner:latest')
    expect(pushed.ok).toBe(true)
    expect(pushed.world.registry.repos['ada/weather-cleaner'].tags.latest.pusher).toBe('ada')
    expect(exec(pushed.world, 'runner', 'ls').exitCode).toBe(0)
  })
})

describe('USER and LABEL', () => {
  const build = (dockerfile: string) => {
    const s = running({ Dockerfile: dockerfile })
    s.ok('docker build -t demo .')
    return s
  }

  it('runs the container (and later RUN steps) as the USER, if /etc/passwd has it', () => {
    const s = build('FROM python:3.11-slim\nUSER nobody\nRUN whoami > /built-by.txt\nCMD ["cat", "/built-by.txt"]\n')
    expect(s.ok('docker run --rm demo')).toBe('nobody')
    expect(s.ok('docker run --rm demo whoami')).toBe('nobody')
    expect(s.ok('docker run --rm -u root demo whoami')).toBe('root')
    expect(JSON.parse(s.ok('docker inspect demo'))[0].Config.User).toBe('nobody')
  })

  it('refuses an unknown user like Docker, at build time for RUN and at run time', () => {
    const s = build('FROM python:3.11-slim\nUSER appuser\nCMD ["whoami"]\n')
    expect(s.fails('docker run --rm demo')).toBe('docker: Error response from daemon: unable to find user appuser: no matching entries in passwd file')
    expect(s.last!.exitCode).toBe(126)
    const t = running({ Dockerfile: 'FROM python:3.11-slim\nUSER appuser\nRUN echo hi\n' })
    expect(t.fails('docker build -t demo .')).toContain('unable to find user appuser: no matching entries in passwd file')
  })

  it('allows a numeric uid without a name, as Docker does', () => {
    const s = build('FROM python:3.11-slim\nUSER 1000\nCMD ["whoami"]\n')
    expect(s.fails('docker run --rm demo')).toContain('whoami: cannot find name for user ID 1000')
    expect(s.ok('docker run --rm -u 65534 demo whoami')).toBe('nobody')
  })

  it('creates users with useradd (Debian) and adduser -D (Alpine), in the image\'s /etc/passwd', () => {
    const s = build('FROM python:3.11-slim\nRUN useradd -m appuser\nUSER appuser\nWORKDIR /app\nCMD ["whoami"]\n')
    expect(s.ok('docker run --rm demo')).toBe('appuser')
    expect(s.ok('docker run --rm demo cat /etc/passwd').split('\n')).toContain('appuser:x:1000:1000::/home/appuser:/bin/sh')
    expect(s.ok('docker run --rm demo ls /home')).toBe('appuser/')
    const alpine = build('FROM python:3.11-alpine\nRUN adduser -D appuser\nUSER appuser\nCMD ["whoami"]\n')
    expect(alpine.ok('docker run --rm demo')).toBe('appuser')
  })

  it('refuses useradd like the real tools: not root, duplicates, wrong distribution, not on the laptop', () => {
    const asNobody = running({ Dockerfile: 'FROM python:3.11-slim\nUSER nobody\nRUN useradd appuser\n' })
    expect(asNobody.fails('docker build -t demo .')).toContain('useradd: Permission denied.')
    const twice = running({ Dockerfile: 'FROM python:3.11-slim\nRUN useradd appuser\nRUN useradd appuser\n' })
    expect(twice.fails('docker build -t demo .')).toContain("useradd: user 'appuser' already exists")
    const alpine = running({ Dockerfile: 'FROM python:3.11-alpine\nRUN useradd appuser\n' })
    expect(alpine.fails('docker build -t demo .')).toContain('useradd: not found')
    const debianAdduser = running({ Dockerfile: 'FROM python:3.11-slim\nRUN adduser appuser\n' })
    expect(debianAdduser.fails('docker build -t demo .')).toContain('use useradd -m <name>')
    expect(running().fails('useradd appuser')).toBe('command not found: useradd')
  })

  it('stores LABELs in the image config', () => {
    const s = build('FROM python:3.11-slim\nLABEL maintainer="ada@example.com" version=1.0\nCMD ["python", "--version"]\n')
    expect(JSON.parse(s.ok('docker inspect demo'))[0].Config.Labels).toEqual({ maintainer: 'ada@example.com', version: '1.0' })
  })

  it('shows an empty User and no Labels when the Dockerfile sets neither', () => {
    const s = build('FROM python:3.11-slim\nCMD ["python", "--version"]\n')
    const doc = JSON.parse(s.ok('docker inspect demo'))[0]
    expect(doc.Config.User).toBe('')
    expect(doc.Config.Labels).toBeNull()
  })
})
