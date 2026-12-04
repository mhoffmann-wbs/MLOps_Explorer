// Turns what a step did (its events) into packets travelling along the overview map's edges.
import { JOURNEY } from '../../content/map'
import type { JobRun, SimEvent, World } from '../../sim/types'

export type PacketTone = 'neutral' | 'ok' | 'bad' | 'skipped'

export interface Packet {
  edge: string
  /** Start delay in "hops" (each hop is one packet travel time). */
  hop: number
  tone: PacketTone
}

const JOB_NODE: [RegExp, string][] = [
  [/lint|format|ruff/i, 'lint'],
  [/test|pytest/i, 'test'],
  [/build|push|docker|deploy|image|publish/i, 'buildpush'],
]

const jobNode = (job: JobRun) => JOB_NODE.find(([re]) => re.test(job.id) || re.test(job.name))?.[1]
const tone = (c: JobRun['conclusion']): PacketTone => (c === 'success' ? 'ok' : c === 'failure' ? 'bad' : 'skipped')

/** Packets for one workflow run: trigger, then the jobs it ran (coloured by result), then the image to the registry. */
function runPackets(world: World, runId: number, start: number): Packet[] {
  const run = world.github.runs.find((r) => r.id === runId)
  const out: Packet[] = [{ edge: 'trigger', hop: start, tone: run?.conclusion === 'failure' && !run.jobs.length ? 'bad' : 'neutral' }]
  if (!run) return out
  for (const job of run.jobs) {
    const node = jobNode(job)
    if (node === 'lint' || node === 'test') {
      out.push({ edge: `to-${node}`, hop: start + 1, tone: 'neutral' })
      out.push({ edge: `${node}-gate`, hop: start + 2, tone: tone(job.conclusion) })
    } else if (node === 'buildpush') {
      const usesSecrets = job.steps.some((s) => s.log.some((l) => l.text.includes('***')) || /login/i.test(s.name))
      if (usesSecrets) out.push({ edge: 'use-secrets', hop: start + 2, tone: 'neutral' })
      const pushed = job.conclusion === 'success' && job.steps.some((s) => /push/i.test(s.name) && s.conclusion === 'success')
      if (pushed) out.push({ edge: 'publish', hop: start + 3, tone: 'ok' })
      else if (job.conclusion === 'skipped') out.push({ edge: 'publish', hop: start + 3, tone: 'skipped' })
    }
  }
  return out
}

export function eventsToPackets(world: World, events: SimEvent[]): Packet[] {
  const out: Packet[] = []
  // Each kind of event starts after the previous one, so a `git commit && git push` reads left to right.
  let hop = 0
  const add = (edge: string, t: PacketTone = 'neutral') => {
    if (!out.some((p) => p.edge === edge)) out.push({ edge, hop: hop++, tone: t })
  }
  for (const e of events) {
    switch (e.type) {
      case 'command':
        if (/^\s*(pytest|ruff|pre-commit|python3? -m pytest)\b/.test(e.command)) add('check', e.exitCode ? 'bad' : 'ok')
        else if (/^\s*git restore\b(?!.*--staged)/.test(e.command) && !e.exitCode) add('checkout')
        break
      case 'staged':
        add('add')
        break
      case 'commit':
        add('commit')
        break
      case 'head-moved':
        if (/^(checkout|switch|reset|restore)/.test(e.reason)) add('checkout')
        break
      case 'pushed':
        add('push')
        break
      case 'fetched':
        add('pull')
        break
      case 'gh':
        if (e.action === 'fork') add('fork')
        else if (e.action === 'open-pr') add('open-pr')
        else if (e.action === 'merge-pr') add('merge-pr', 'ok')
        else if (e.action === 'set-secret') add('use-secrets')
        break
      case 'workflow-run': {
        const packets = runPackets(world, e.run, hop)
        out.push(...packets)
        hop = Math.max(hop, ...packets.map((p) => p.hop + 1))
        break
      }
      case 'docker':
        if (e.action === 'build') add('build', e.ok ? 'ok' : 'bad')
        else if (e.action === 'run' || e.action === 'compose') add('run', e.ok ? 'neutral' : 'bad')
        else if (e.action === 'push') add('docker-push', e.ok ? 'ok' : 'bad')
        else if (e.action === 'pull') add('docker-pull', e.ok ? 'neutral' : 'bad')
        break
    }
  }
  return out
}

/** The scripted "Play the journey" animation. */
export const journeyPackets = (): Packet[] => JOURNEY.flatMap((group, hop) => group.map((edge) => ({ edge, hop, tone: 'neutral' as const })))
