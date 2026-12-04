import { useState } from 'react'
import { CHAPTERS } from '../../content/chapters'
import { MISSION_TEXT, SANDBOX_TEXT } from '../../content/missions'
import { quizzesForMission, type Quiz } from '../../content/quizzes'
import { describeHubAction, type HubAction } from '../../sim/docker/hub'
import { describeAction, type GhAction } from '../../sim/github/actions'
import { MISSIONS } from '../../sim/missions'
import type { Goal, MissionState, Step } from '../../sim/missions/types'
import { QuizCard } from '../quiz/QuizCard'
import type { Mode } from './useWorkspace'

interface Props {
  mode: Mode
  setMode: (m: Mode) => void
  goals: { goal: Goal; done: boolean }[]
  completed: string[]
  hintsShown: number
  revealHint: () => void
  reset: () => void
  type: (command: string) => void
  /** Applies a scripted editor save from the solution. */
  applyEdit: (step: Extract<Step, { edit: string }>) => void
  runGithub: (action: GhAction | ((s: MissionState) => GhAction)) => void
  runHub: (action: HubAction | ((s: MissionState) => HubAction)) => void
  /** Types a command computed from the current state (e.g. one containing a fresh access token). */
  typeFor: (command: (s: MissionState) => string) => void
  switchMachine: (id: string) => void
}

const COMMAND_START = /^(git|ls|cd|cat|echo|mkdir|touch|rm|mv|pwd|code)\b/

/** Text with `code` spans; command-like spans become chips that type into the terminal. */
export function RichText({ text, type }: { text: string; type: (c: string) => void }) {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/)
  return (
    <>
      {parts.map((p, i) => {
        if (p.startsWith('**')) return <b key={i}>{p.slice(2, -2)}</b>
        if (!p.startsWith('`')) return <span key={i}>{p}</span>
        const code = p.slice(1, -1)
        return COMMAND_START.test(code) ? (
          <button key={i} className="cmd-chip inline" onClick={() => type(code)} title="Type into the terminal">
            {code}
          </button>
        ) : (
          <code key={i}>{code}</code>
        )
      })}
    </>
  )
}

export function MissionPanel({ mode, setMode, goals, completed, hintsShown, revealHint, reset, type, applyEdit, runGithub, runHub, typeFor, switchMachine }: Props) {
  const [showSolution, setShowSolution] = useState(false)
  const mission = mode.kind === 'mission' ? MISSIONS.find((m) => m.id === mode.id) : undefined
  const text = mission ? MISSION_TEXT[mission.id] : undefined
  const index = mission ? MISSIONS.indexOf(mission) : -1
  const next = index >= 0 ? MISSIONS[index + 1] : undefined
  const done = goals.length > 0 && goals.every((g) => g.done)
  // Checkpoint questions appear once their goal is reached (before students try the next step); the rest at the end.
  const reached = (q: Quiz) => done || q.checkpoint === 'start' || (!!q.checkpoint && goals.some((g) => g.goal.id === q.checkpoint && g.done))
  const quizzes = mission ? quizzesForMission(mission.id).filter(reached) : []

  return (
    <aside className="mission-panel">
      <label className="mission-select">
        <span className="section-title">Mission</span>
        <select
          value={mode.kind === 'sandbox' ? 'sandbox' : mode.id}
          onChange={(e) => {
            setShowSolution(false)
            setMode(e.target.value === 'sandbox' ? { kind: 'sandbox' } : { kind: 'mission', id: e.target.value })
          }}
        >
          <option value="sandbox">🧪 Free sandbox</option>
          {CHAPTERS.map((ch) => {
            const ms = MISSIONS.filter((m) => m.chapter === ch.id)
            if (!ms.length) return null
            return (
              <optgroup key={ch.id} label={ch.title}>
                {ms.map((m, i) => (
                  <option key={m.id} value={m.id}>
                    {completed.includes(m.id) ? '✓ ' : ''}
                    {i + 1}. {m.title}
                  </option>
                ))}
              </optgroup>
            )
          })}
        </select>
      </label>

      {!mission && (
        <div className="mission-body">
          <h2>Free sandbox</h2>
          {SANDBOX_TEXT.intro.map((p, i) => (
            <p key={i}>
              <RichText text={p} type={type} />
            </p>
          ))}
          <button className="btn" onClick={reset}>
            Start over
          </button>
        </div>
      )}

      {mission && text && (
        <div className="mission-body">
          <h2>{mission.title}</h2>
          {text.intro.map((p, i) => (
            <p key={i}>
              <RichText text={p} type={type} />
            </p>
          ))}

          <h3 className="section-title">Goals</h3>
          <ul className="goals">
            {goals.map(({ goal, done: ok }) => (
              <li key={goal.id} className={ok ? 'done' : ''}>
                <span className="check" aria-hidden>
                  {ok ? '✓' : ''}
                </span>
                {goal.label}
              </li>
            ))}
          </ul>

          {done && (
            <div className="mission-success">
              <b>🎉 Mission complete!</b> {text.success}
              {next && (
                <button className="btn primary" onClick={() => setMode({ kind: 'mission', id: next.id })}>
                  Next: {next.title} →
                </button>
              )}
            </div>
          )}

          {quizzes.length > 0 && (
            <>
              <h3 className="section-title">{done ? 'Check your understanding' : 'Predict the outcome'}</h3>
              {quizzes.map((q) => (
                <QuizCard key={q.id} quiz={q} />
              ))}
            </>
          )}

          <h3 className="section-title">Hints</h3>
          <ol className="hints">
            {text.hints.slice(0, hintsShown).map((h, i) => (
              <li key={i}>
                <RichText text={h} type={type} />
              </li>
            ))}
          </ol>
          {hintsShown < text.hints.length && (
            <button className="btn" onClick={revealHint}>
              {hintsShown ? 'Another hint' : 'Show a hint'} ({hintsShown}/{text.hints.length})
            </button>
          )}

          <div className="mission-actions">
            <button className="btn" onClick={() => setShowSolution((s) => !s)}>
              {showSolution ? 'Hide solution' : 'Show solution'}
            </button>
            <button className="btn" onClick={reset} title="Back to the mission's start">
              Restart mission
            </button>
          </div>
          {showSolution && (
            <ol className="solution">
              {mission.solution.map((step, i) => (
                <li key={i}>
                  {typeof step === 'string' ? (
                    <button className="cmd-chip" onClick={() => type(step)}>
                      {step}
                    </button>
                  ) : 'edit' in step ? (
                    <button className="btn small" onClick={() => applyEdit(step)}>
                      ✎ edit {step.edit}
                    </button>
                  ) : 'github' in step ? (
                    <button className="btn small" onClick={() => runGithub(step.github)}>
                      🌐 {typeof step.github === 'function' ? 'paste your public key on GitHub' : describeAction('you', step.github).replace(/^\S+ /, '')}
                    </button>
                  ) : 'command' in step ? (
                    <button className="cmd-chip" onClick={() => typeFor(step.command)}>
                      ⌨ type the command
                    </button>
                  ) : 'hub' in step ? (
                    <button className="btn small" onClick={() => runHub(step.hub)}>
                      🐳 {typeof step.hub === 'function' ? 'on the registry' : describeHubAction('you', step.hub).replace(/^\S+ /, '')}
                    </button>
                  ) : (
                    <button className="btn small" onClick={() => switchMachine(step.machine)}>
                      💻 switch to {step.machine}
                    </button>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </aside>
  )
}
