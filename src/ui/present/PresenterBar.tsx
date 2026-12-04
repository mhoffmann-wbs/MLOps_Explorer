// Step-by-step presenting in the workspace. In a mission, ▶ plays the next step of the reference solution (the
// command appears in the terminal exactly as if typed) and ◀ rewinds the time machine to before it. In the sandbox,
// ◀ ▶ walk the time machine through what has been done so far.
import { useState } from 'react'
import { narrate } from '../../content/commands'
import { goalStatus } from '../../sim/missions/runner'
import type { Step } from '../../sim/missions/types'
import { current, sessionStepFor } from '../../sim/session'
import { Prose } from '../quiz/Prose'
import type { Workspace } from '../workspace/useWorkspace'
import { usePresenterKeys } from './keys'
import './present.css'

interface Mark {
  cursor: number
  machine: string
}

/** What the presenter says about a step that was just played. */
function narration(step: Step, line: string | undefined): string {
  if (typeof step === 'string') return narrate(step) ?? 'Run this command and read what it prints.'
  if ('edit' in step) return `Edit \`${step.edit}\` in the editor and save it: the change lands in the working directory.`
  if ('machine' in step) return `Switch to the terminal of \`${step.machine}\`.`
  if ('command' in step && line) return narrate(line) ?? 'Run this command.'
  return line ? `On the website: ${line}.` : ''
}

const label = (step: Step | undefined): string =>
  step === undefined
    ? ''
    : typeof step === 'string'
      ? step
      : 'edit' in step
        ? `✎ edit ${step.edit}`
        : 'github' in step
          ? '🌐 an action on GitHub'
          : 'hub' in step
            ? '🐳 an action on the registry'
            : 'command' in step
              ? '⌨ a command'
              : `💻 switch to ${step.machine}`

export function PresenterBar({ ws, onStep }: { ws: Workspace; onStep: (step: Step) => void }) {
  const { mission, session } = ws
  const [play, setPlay] = useState<{ mission: string; index: number; marks: Mark[] }>({ mission: '', index: 0, marks: [] })
  // A different mission starts a fresh run-through.
  const state = play.mission === mission?.id ? play : { mission: mission?.id ?? '', index: 0, marks: [] }
  const solution = mission?.solution ?? []

  const next = () => {
    if (!mission) return ws.rewindTo(session.cursor + 1)
    if (state.index >= solution.length) return
    const step = solution[state.index]
    const marks = [...state.marks, { cursor: session.cursor, machine: ws.machineId }]
    if (typeof step === 'object' && 'machine' in step && !('edit' in step)) ws.setMachine(step.machine)
    else ws.performStep(sessionStepFor(current(session).state, ws.machineId, step, ws.actor)!)
    setPlay({ mission: mission.id, index: state.index + 1, marks })
    onStep(step)
  }
  const prev = () => {
    if (!mission) return ws.rewindTo(session.cursor - 1)
    const mark = state.marks.at(-1)
    if (!mark) return
    ws.rewindTo(mark.cursor)
    ws.setMachine(mark.machine)
    setPlay({ mission: mission.id, index: state.index - 1, marks: state.marks.slice(0, -1) })
  }
  const restart = () => {
    ws.reset()
    ws.setMachine(null)
    setPlay({ mission: mission?.id ?? '', index: 0, marks: [] })
  }
  usePresenterKeys(true, prev, next)

  if (!mission) {
    const snap = current(session)
    const step = snap.step
    const line = step && 'command' in step ? step.command : snap.state.history.at(-1)?.line
    return (
      <div className="presenter-bar card">
        <button className="btn" onClick={prev} disabled={session.cursor === 0} aria-label="Back one step">
          ◀
        </button>
        <div className="presenter-text" aria-live="polite">
          <span className="presenter-step">
            Time machine · step {session.cursor}/{session.snapshots.length - 1}
          </span>
          {step && line ? (
            <>
              <code className="presenter-cmd">{line}</code>
              <span className="presenter-say">{('command' in step && narrate(step.command)) || ''}</span>
            </>
          ) : (
            <span className="presenter-say muted">Run commands, then walk back through them with ◀ ▶. Pick a mission to step through its solution.</span>
          )}
        </div>
        <button className="btn primary" onClick={next} disabled={session.cursor >= session.snapshots.length - 1} aria-label="Forward one step">
          ▶
        </button>
      </div>
    )
  }

  const last = state.index > 0 ? solution[state.index - 1] : undefined
  const snap = current(session)
  const lastLine = last && typeof last === 'object' && !('edit' in last) && !('machine' in last) ? snap.state.history.at(-1)?.line : undefined
  const mark = state.marks.at(-1)
  const before = mark ? session.snapshots[mark.cursor] : undefined
  const newlyDone =
    last && before ? goalStatus(mission, snap.state).filter((g, i) => g.done && !goalStatus(mission, before.state)[i].done).map((g) => g.goal.label) : []

  return (
    <div className="presenter-bar card">
      <button className="btn" onClick={prev} disabled={state.index === 0} aria-label="Previous step">
        ◀
      </button>
      <div className="presenter-text" aria-live="polite">
        <span className="presenter-step">
          {mission.title} · step {state.index}/{solution.length}
          {state.index === 0 && session.cursor > 0 && (
            <button className="link-btn" onClick={restart}>
              restart the mission first
            </button>
          )}
        </span>
        {last ? (
          <>
            <code className="presenter-cmd">{lastLine ?? label(last)}</code>
            <span className="presenter-say">
              <Prose text={narration(last, lastLine)} />
            </span>
            {newlyDone.map((g) => (
              <span key={g} className="presenter-goal">
                ✓ {g}
              </span>
            ))}
          </>
        ) : (
          <span className="presenter-say muted">Press ▶ or → to play the reference solution one step at a time.</span>
        )}
        {state.index < solution.length ? (
          <span className="presenter-next">
            Next: <code>{label(solution[state.index])}</code>
          </span>
        ) : (
          <span className="presenter-next">That was the last step.</span>
        )}
      </div>
      <button className="btn primary" onClick={next} disabled={state.index >= solution.length} aria-label="Next step">
        ▶
      </button>
    </div>
  )
}
