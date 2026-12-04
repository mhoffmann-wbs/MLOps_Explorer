// What a container's shell can run: the commands the simulation provides, minus anything that only exists on the laptop.
import { isInstalled } from '../tools/env'
import type { Machine } from '../types'

/** Built-ins and tools that exist inside a container (pytest and ruff only once pip-installed). */
export const CONTAINER_COMMANDS = new Set(['cd', 'pwd', 'ls', 'cat', 'mkdir', 'touch', 'rm', 'mv', 'echo', 'clear', 'whoami', 'python', 'python3', 'pip', 'pip3', 'pytest', 'ruff'])

/** Real commands the simulation doesn't implement: they say so instead of pretending to be missing. */
const NOT_SIMULATED = new Set(['apt', 'apt-get', 'apk', 'curl', 'wget', 'make', 'gcc', 'useradd', 'adduser', 'chmod', 'chown', 'cp', 'grep', 'find', 'head', 'tail', 'env', 'which'])

/** The shell's complaint when `name` can't run inside a container, or null if it can. */
export function containerMissing(m: Pick<Machine, 'python' | 'isContainer'>, name: string): string | null {
  if (NOT_SIMULATED.has(name)) return `sh: 1: ${name}: not supported in this simulation`
  if (!CONTAINER_COMMANDS.has(name)) return `sh: 1: ${name}: not found`
  if ((name === 'pytest' || name === 'ruff') && !isInstalled(m as Machine, name)) return `sh: 1: ${name}: not found`
  return null
}
