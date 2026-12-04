import { useState } from 'react'
import { COMMIT_TYPES, coachCommitMessage } from '../../content/commitCoach'
import type { Snapshot } from '../../sim/session'
import type { World } from '../../sim/types'
import { Prose } from '../quiz/Prose'

const VERDICT = { great: '✓ Great commit message', ok: '👍 Good message, one tip', improve: '💡 The message could be clearer' }

/** Feedback on the message of a commit the student just made (not merges, reverts and other generated messages). */
export function CommitCoach({ snap, world }: { snap: Snapshot; world: World }) {
  const [open, setOpen] = useState<Snapshot | null>(null)
  const machine = snap.step && 'machine' in snap.step ? world.machines[snap.step.machine] : undefined
  const event = snap.events.find((e) => e.type === 'commit' && (e.kind === 'normal' || e.kind === 'amend'))
  const commit = machine && event?.type === 'commit' ? machine.repos[event.repo]?.commits[event.hash] : undefined
  if (!commit) return null

  const c = coachCommitMessage(commit.message)
  const expanded = open === snap
  return (
    <div className="coach">
      <button className={`coach-pill verdict-${c.verdict}`} onClick={() => setOpen(expanded ? null : snap)} aria-expanded={expanded}>
        {VERDICT[c.verdict]}
      </button>
      {expanded && (
        <div className="coach-pop card" role="dialog" aria-label="Commit coach">
          <p className="coach-msg">
            <code>{commit.message.split('\n')[0]}</code>
          </p>
          {c.type && (
            <p className="muted">
              Type <code>{c.type}</code>: {COMMIT_TYPES[c.type]}
              {c.scope && (
                <>
                  , scope <code>{c.scope}</code>
                </>
              )}
              {c.breaking && ', marked as a breaking change (!)'}.
            </p>
          )}
          {c.tips.length ? (
            <ul>
              {c.tips.map((t) => (
                <li key={t}>
                  <Prose text={t} />
                </li>
              ))}
            </ul>
          ) : (
            <p>
              <Prose text="Conventional type, specific, imperative and short: exactly what a teammate scanning `git log --oneline` hopes to see." />
            </p>
          )}
          {c.verdict !== 'great' && (
            <p className="muted">
              Not pushed yet? <code>git commit --amend -m "…"</code> rewrites the message.
            </p>
          )}
        </div>
      )}
    </div>
  )
}
