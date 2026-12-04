import { describeHubAction } from '../../sim/docker/hub'
import { describeAction } from '../../sim/github/actions'
import type { Session } from '../../sim/session'

interface Props {
  session: Session
  rewindTo: (i: number) => void
}

const label = (session: Session, i: number) => {
  const step = session.snapshots[i].step
  if (!step) return 'start'
  if ('command' in step) return step.command
  if ('github' in step) return `🌐 ${describeAction(step.actor, step.github)}`
  if ('hub' in step) return `🐳 ${describeHubAction(step.actor, step.hub)}`
  return `✎ saved ${step.edit.slice(step.edit.lastIndexOf('/') + 1)}`
}

export function TimeMachine({ session, rewindTo }: Props) {
  const last = session.snapshots.length - 1
  const { cursor } = session
  return (
    <div className="time-machine">
      <span className="section-title">Time machine</span>
      <button className="btn small" onClick={() => rewindTo(cursor - 1)} disabled={cursor === 0} aria-label="One step back">
        ◀
      </button>
      <input
        type="range"
        min={0}
        max={last}
        value={cursor}
        onChange={(e) => rewindTo(Number(e.target.value))}
        disabled={last === 0}
        aria-label="Rewind to step"
      />
      <button className="btn small" onClick={() => rewindTo(cursor + 1)} disabled={cursor === last} aria-label="One step forward">
        ▶
      </button>
      <span className="tm-label">
        <span className="muted">
          step {cursor}/{last}
        </span>{' '}
        <code>{label(session, cursor)}</code>
      </span>
      {cursor < last && (
        <button className="btn small" onClick={() => rewindTo(last)}>
          Back to now
        </button>
      )}
    </div>
  )
}
