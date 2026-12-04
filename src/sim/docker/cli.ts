// The `docker` command: dispatches to the subcommands (also their `container …` / `image …` spellings) and keeps
// the sandbox honest about everything that isn't simulated.
import { Fail, print, type Ctx } from '../context'
import { compose } from './compose'
import { dockerExec, logs, ps, restart, rm, run, start, stop } from './cmd-containers'
import { build, history, images, inspect, rmi, tag } from './cmd-images'
import { builderPrune, containerPrune, dockerLogin, dockerLogout, imagePrune, pull, push, systemDf, systemPrune, volume } from './cmd-system'
import { DOCKER_VERSION, info, requireRunning, version } from './daemon'

/** Real subcommands the simulation doesn't implement. */
const NOT_SIMULATED = new Set(['attach', 'commit', 'context', 'cp', 'create', 'diff', 'events', 'export', 'import', 'kill', 'load', 'network', 'pause', 'port', 'rename', 'save', 'scout', 'service', 'stack', 'stats', 'swarm', 'top', 'unpause', 'update', 'wait', 'manifest', 'plugin', 'trust', 'node'])

const USAGE = `Usage:  docker [OPTIONS] COMMAND

Common commands in this simulation:
  run         Create and run a new container from an image
  exec        Execute a command in a running container
  ps          List containers
  build       Build an image from a Dockerfile
  images      List images
  pull        Download an image from a registry
  push        Upload an image to a registry
  login       Log in to a registry
  logs        Fetch the logs of a container
  compose     Run multi-container applications (docker compose up / down / ps)

Run 'docker COMMAND --help' for more information on a command.`

export function docker(ctx: Ctx, args: string[]) {
  const [sub, ...rest] = args
  switch (sub) {
    case undefined:
    case '--help':
    case 'help':
      return print(ctx, USAGE)
    case '--version':
    case '-v':
      return print(ctx, `Docker version ${DOCKER_VERSION}, build ce12230`)
    case 'version':
      return version(ctx)
    case 'info':
      return info(ctx)
    case 'run':
      return run(ctx, rest)
    case 'ps':
      return ps(ctx, rest)
    case 'logs':
      return logs(ctx, rest)
    case 'start':
      return start(ctx, rest)
    case 'stop':
      return stop(ctx, rest)
    case 'restart':
      return restart(ctx, rest)
    case 'rm':
      return rm(ctx, rest)
    case 'exec':
      return dockerExec(ctx, rest)
    case 'build':
      return build(ctx, rest)
    case 'buildx':
      if (rest[0] === 'build') return build(ctx, rest.slice(1))
      throw new Fail(`docker buildx ${rest[0] ?? ''}: not supported in this simulation (only docker buildx build)`, 1)
    case 'builder':
      if (rest[0] === 'prune') return builderPrune(ctx, rest.slice(1))
      if (rest[0] === 'build') return build(ctx, rest.slice(1))
      throw new Fail(`docker builder ${rest[0] ?? ''}: not supported in this simulation (try docker builder prune)`, 1)
    case 'images':
      return images(ctx, rest)
    case 'rmi':
      return rmi(ctx, rest)
    case 'tag':
      return tag(ctx, rest)
    case 'history':
      return history(ctx, rest)
    case 'inspect':
      return inspect(ctx, rest)
    case 'push':
      return push(ctx, rest)
    case 'pull':
      return pull(ctx, rest)
    case 'login':
      return dockerLogin(ctx, rest)
    case 'logout':
      return dockerLogout(ctx)
    case 'volume':
      return volume(ctx, rest)
    case 'compose':
      return compose(ctx, rest)
    case 'system':
      return system(ctx, rest)
    case 'container':
      return management(ctx, 'container', rest)
    case 'image':
      return management(ctx, 'image', rest)
    default:
      if (sub.startsWith('-')) throw new Fail(`unknown flag: ${sub}\nSee 'docker --help'.`, 125)
      if (NOT_SIMULATED.has(sub)) {
        requireRunning(ctx)
        throw new Fail(`docker ${sub}: not supported in this simulation`, 1)
      }
      throw new Fail(`docker: '${sub}' is not a docker command.\nSee 'docker --help'`, 1)
  }
}

function system(ctx: Ctx, args: string[]) {
  const [sub, ...rest] = args
  if (sub === 'prune') return systemPrune(ctx, rest)
  if (sub === 'df') return systemDf(ctx)
  if (sub === 'info') return info(ctx)
  throw new Fail(`docker system ${sub ?? ''}: not supported in this simulation (try prune, df)`, 1)
}

/** `docker container ls` is `docker ps`, `docker image rm` is `docker rmi`, … */
function management(ctx: Ctx, kind: 'container' | 'image', args: string[]) {
  const [sub, ...rest] = args
  const table: Record<string, Record<string, (c: Ctx, a: string[]) => void>> = {
    container: {
      ls: (c, a) => ps(c, a, true),
      list: (c, a) => ps(c, a, true),
      ps: (c, a) => ps(c, a, true),
      run: run,
      start: start,
      stop: stop,
      restart: restart,
      rm: rm,
      remove: rm,
      logs: logs,
      exec: dockerExec,
      inspect: inspect,
      prune: containerPrune,
    },
    image: { ls: images, list: images, rm: rmi, remove: rmi, prune: imagePrune, history: history, inspect: inspect, tag: tag, build: build, pull: pull, push: push },
  }
  const handler = sub ? table[kind][sub] : undefined
  if (!handler) throw new Fail(`docker ${kind} ${sub ?? ''}: not supported in this simulation (try ${Object.keys(table[kind]).filter((k) => !['list', 'remove'].includes(k)).join(', ')})`, 1)
  return handler(ctx, rest)
}
