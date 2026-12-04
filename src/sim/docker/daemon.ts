// The Docker daemon: it must be running (Docker Desktop started with `open -a Docker`) before most commands work.
import { Fail, print, type Ctx } from '../context'
import { ensureEngine, engineOf } from './images'

export const DOCKER_VERSION = '27.3.1'

export const DAEMON_DOWN = 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?'

/** Throws the real "Cannot connect to the Docker daemon" error unless the engine is running. */
export function requireRunning(ctx: Ctx, prefix = '') {
  if (!engineOf(ctx.machine).running) throw new Fail(`${prefix}${DAEMON_DOWN}`, 1)
}

/** `open -a Docker` (macOS): starts Docker Desktop. Any other app is not available. */
export function openApp(ctx: Ctx, args: string[]) {
  const name = args.filter((a) => !a.startsWith('-')).join(' ')
  if (!/^docker(\s+desktop)?(\.app)?$/i.test(name)) throw new Fail(`Unable to find application named '${name}'`, 1)
  const engine = ensureEngine(ctx.machine)
  if (!engine.running) {
    engine.running = true
    print(ctx, '(Docker Desktop is starting... the engine is ready now)', 'muted')
  }
}

const CLIENT = [
  'Client:',
  ` Version:           ${DOCKER_VERSION}`,
  ' API version:       1.47',
  ' Go version:        go1.22.7',
  ' Git commit:        ce12230',
  ' OS/Arch:           darwin/arm64',
  ' Context:           desktop-linux',
]

export function version(ctx: Ctx) {
  for (const l of CLIENT) print(ctx, l)
  requireRunning(ctx)
  print(ctx, `\nServer: Docker Desktop 4.35.1 (172550)\n Engine:\n  Version:          ${DOCKER_VERSION}\n  API version:      1.47 (minimum version 1.24)\n  OS/Arch:          linux/arm64`)
}

export function info(ctx: Ctx) {
  const e = engineOf(ctx.machine)
  for (const l of CLIENT.slice(0, 2)) print(ctx, l)
  requireRunning(ctx)
  const running = e.containers.filter((c) => c.status === 'running').length
  print(ctx, '\nServer:')
  print(ctx, ` Containers: ${e.containers.length}\n  Running: ${running}\n  Paused: 0\n  Stopped: ${e.containers.length - running}`)
  print(ctx, ` Images: ${Object.keys(e.images).length}\n Server Version: ${DOCKER_VERSION}\n Operating System: Docker Desktop\n OSType: linux\n Architecture: aarch64\n CPUs: 8\n Total Memory: 7.652GiB`)
}
