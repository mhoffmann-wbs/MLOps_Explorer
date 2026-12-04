// Workspace state: which mission (or the sandbox) is open, its session (time machine), and progress.
// Sessions persist in localStorage as their steps and are rebuilt by replaying them (the engine is deterministic).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { missionById, sandboxStart } from '../../sim/missions'
import { goalStatus } from '../../sim/missions/runner'
import type { HubAction } from '../../sim/docker/hub'
import type { GhAction } from '../../sim/github/actions'
import { current, perform, replay, rewind, sessionSteps, startSession, type Session, type SessionStep } from '../../sim/session'

export type Mode = { kind: 'sandbox' } | { kind: 'mission'; id: string }

interface Stored {
  mode: Mode
  sessions: Record<string, { steps: SessionStep[]; cursor: number }>
  completed: string[]
  hints: Record<string, number>
}

const KEY = 'mlops-explorer:workspace:v1'
const keyOf = (mode: Mode) => (mode.kind === 'sandbox' ? 'sandbox' : mode.id)

function load(): Stored {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return JSON.parse(raw) as Stored
  } catch {
    /* storage unavailable or corrupt */
  }
  return { mode: { kind: 'sandbox' }, sessions: {}, completed: [], hints: {} }
}

/** Ids of the missions completed so far (for the overview's progress). */
export const loadCompleted = (): string[] => load().completed

function save(stored: Stored) {
  try {
    localStorage.setItem(KEY, JSON.stringify(stored))
  } catch {
    /* storage unavailable or full */
  }
}

function startFor(mode: Mode) {
  if (mode.kind === 'mission') {
    const m = missionById(mode.id)
    if (m) return m.start()
  }
  return sandboxStart()
}

const botsFor = (mode: Mode) => (mode.kind === 'mission' ? missionById(mode.id)?.bots : undefined)

function build(mode: Mode, saved?: { steps: SessionStep[]; cursor: number }): Session {
  const start = startFor(mode)
  if (!saved) return startSession(start)
  try {
    return replay(start, saved.steps, saved.cursor, botsFor(mode))
  } catch {
    return startSession(start) // e.g. a mission changed since the steps were stored
  }
}

function pickMode(stored: Stored, initialMission?: string): Mode {
  if (initialMission && missionById(initialMission)) return { kind: 'mission', id: initialMission }
  const m = stored.mode
  return m.kind === 'mission' && !missionById(m.id) ? { kind: 'sandbox' } : m
}

export function useWorkspace(initialMission?: string) {
  const [initial] = useState(load)
  // Steps of the sessions not currently open; only touched in effects and event handlers.
  const sessions = useRef(initial.sessions)
  const [mode, setModeState] = useState<Mode>(() => pickMode(initial, initialMission))
  const [session, setSession] = useState<Session>(() => {
    const m = pickMode(initial, initialMission)
    return build(m, initial.sessions[keyOf(m)])
  })
  const [storedCompleted, setStoredCompleted] = useState<string[]>(initial.completed)
  const [hints, setHints] = useState<Record<string, number>>(initial.hints)

  const mission = mode.kind === 'mission' ? missionById(mode.id) : undefined
  const bots = mission?.bots
  const defaultMachine = mission?.machine ?? 'you'
  const [chosenMachine, setMachine] = useState<string | null>(null)
  // The sandbox can act on GitHub as anyone ("switch hats"); missions act as the student.
  const [sandboxActor, setActor] = useState('ada')
  const actor = mission ? (mission.student ?? 'ada') : sandboxActor
  const snap = current(session)
  const machineId = chosenMachine && snap.state.world.machines[chosenMachine] ? chosenMachine : defaultMachine
  const goals = useMemo(() => (mission ? goalStatus(mission, snap.state) : []), [mission, snap])
  const solved = !!mission && goals.length > 0 && goals.every((g) => g.done)
  // A mission counts as completed once all goals were met at some point.
  const completed = useMemo(
    () => (solved && !storedCompleted.includes(mission!.id) ? [...storedCompleted, mission!.id] : storedCompleted),
    [solved, storedCompleted, mission],
  )

  // Persist after every change.
  useEffect(() => {
    sessions.current = { ...sessions.current, [keyOf(mode)]: { steps: sessionSteps(session), cursor: session.cursor } }
    save({ mode, sessions: sessions.current, completed, hints })
  }, [mode, session, completed, hints])

  const run = useCallback((command: string) => setSession((s) => perform(s, { machine: machineId, command }, bots)), [machineId, bots])
  const saveFile = useCallback(
    (path: string, content: string) => setSession((s) => perform(s, { machine: machineId, edit: path, content }, bots)),
    [machineId, bots],
  )
  /** Does something on github.com; returns GitHub's refusal message, if any. */
  const github = useCallback(
    (action: GhAction): string | undefined => {
      const next = perform(session, { machine: machineId, actor, github: action }, bots)
      setSession(next)
      const out = current(next).output[0]
      return current(next).exitCode ? out?.text : undefined
    },
    [session, machineId, actor, bots],
  )
  /** Does something on the registry website; returns its refusal message, if any. */
  const hub = useCallback(
    (action: HubAction): string | undefined => {
      const next = perform(session, { machine: machineId, actor, hub: action }, bots)
      setSession(next)
      const out = current(next).output[0]
      return current(next).exitCode ? out?.text : undefined
    },
    [session, machineId, actor, bots],
  )
  const rewindTo = useCallback((i: number) => setSession((s) => rewind(s, i)), [])
  /** Any prepared step (the presenter plays a mission's reference solution with it). */
  const performStep = useCallback((step: SessionStep) => setSession((s) => perform(s, step, bots)), [bots])

  const setMode = useCallback(
    (next: Mode) => {
      // Keep the current session (and any completion) stored, then open the other one.
      sessions.current = { ...sessions.current, [keyOf(mode)]: { steps: sessionSteps(session), cursor: session.cursor } }
      setStoredCompleted(completed)
      setMachine(null)
      setModeState(next)
      setSession(build(next, sessions.current[keyOf(next)]))
    },
    [mode, session, completed],
  )

  const reset = useCallback(() => {
    setSession(startSession(startFor(mode)))
    if (mode.kind === 'mission') setHints((h) => ({ ...h, [mode.id]: 0 }))
  }, [mode])

  const revealHint = useCallback(() => {
    if (mode.kind === 'mission') setHints((h) => ({ ...h, [mode.id]: (h[mode.id] ?? 0) + 1 }))
  }, [mode])

  return {
    mode,
    mission,
    machineId,
    setMachine,
    actor,
    setActor,
    github,
    hub,
    session,
    snap,
    world: snap.state.world,
    goals,
    completed,
    hintsShown: mode.kind === 'mission' ? (hints[mode.id] ?? 0) : 0,
    run,
    saveFile,
    rewindTo,
    performStep,
    setMode,
    reset,
    revealHint,
  }
}

export type Workspace = ReturnType<typeof useWorkspace>
