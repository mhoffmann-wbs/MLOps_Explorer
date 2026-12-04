import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { describeHubAction } from '../../sim/docker/hub'
import { describeAction } from '../../sim/github/actions'
import type { Snapshot } from '../../sim/session'
import type { Machine } from '../../sim/types'
import { relative } from '../../sim/util/path'
import { prompt } from '../../sim/world'
import { complete } from './completion'
import { COMMAND_GROUPS, suggestions, templateSelection } from './suggestions'

export interface Draft {
  text: string
  select?: [number, number]
  /** Changes on every programmatic update, so the input refocuses even for identical text. */
  nonce: number
}

interface Props {
  machine: Machine
  /** Snapshots up to the time-machine cursor. */
  snapshots: Snapshot[]
  draft: Draft
  setDraft: (d: Draft) => void
  onRun: (line: string) => void
  /** All machines; tabs appear when there is more than one. */
  machines: Machine[]
  setMachine: (id: string) => void
  showButtons: boolean
  setShowButtons: (b: boolean) => void
  /** When rewound, running a command discards later steps. */
  rewound: boolean
}

export function Terminal({ machine, snapshots, draft, setDraft, onRun, machines, setMachine, showButtons, setShowButtons, rewound }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [historyPos, setHistoryPos] = useState<number | null>(null)
  const [options, setOptions] = useState<string[]>([])

  // Scrollback: this machine's steps since the last `clear`.
  const entries = useMemo(() => {
    const mine = snapshots.filter((s) => s.step && s.step.machine === machine.id)
    const lastClear = mine.findLastIndex((s) => s.events.some((e) => e.type === 'clear'))
    return mine.slice(lastClear + 1)
  }, [snapshots, machine.id])
  const commands = useMemo(
    () => snapshots.flatMap((s) => (s.step && 'command' in s.step && s.step.machine === machine.id ? [s.step.command] : [])),
    [snapshots, machine.id],
  )

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight })
  }, [entries.length])

  // Programmatic drafts (chips, buttons) focus the input and place the selection.
  useEffect(() => {
    const el = inputRef.current
    if (!el || draft.nonce === 0) return
    el.focus()
    const [a, b] = draft.select ?? [draft.text.length, draft.text.length]
    el.setSelectionRange(a, b)
  }, [draft])

  const type = (text: string, select = templateSelection(text)) => setDraft({ text, select, nonce: Date.now() })

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      const line = draft.text.trim()
      if (!line) return
      onRun(line)
      setDraft({ text: '', nonce: 0 })
      setHistoryPos(null)
      setOptions([])
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      if (!commands.length) return
      e.preventDefault()
      const pos = historyPos === null ? commands.length : historyPos
      const next = Math.max(0, Math.min(commands.length, pos + (e.key === 'ArrowUp' ? -1 : 1)))
      setHistoryPos(next)
      type(commands[next] ?? '', undefined)
    } else if (e.key === 'Tab') {
      e.preventDefault()
      const c = complete(machine, draft.text)
      setOptions(c.options)
      if (c.text !== draft.text) type(c.text, undefined)
    } else if (e.key === 'l' && e.ctrlKey) {
      e.preventDefault()
      onRun('clear')
    }
  }

  const chips = suggestions(machine)

  return (
    <div className="terminal">
      <div className="term-head">
        <span className="term-title">Terminal</span>
        {machines.length > 1 ? (
          <span className="term-machine machine-tabs" role="tablist">
            {machines.map((m) => (
              <button key={m.id} role="tab" aria-selected={m.id === machine.id} className={m.id === machine.id ? 'active' : ''} onClick={() => setMachine(m.id)}>
                💻 {m.label}
              </button>
            ))}
          </span>
        ) : (
          <span className="muted term-machine">{machine.label}</span>
        )}
        <label className="toggle">
          <input type="checkbox" checked={showButtons} onChange={(e) => setShowButtons(e.target.checked)} /> buttons
        </label>
      </div>
      {showButtons && (
        <div className="cmd-bar">
          {COMMAND_GROUPS.map((g) => (
            <div key={g.title} className="cmd-group">
              <span className="section-title">{g.title}</span>
              {g.commands.map((c) => (
                <button key={c.label} className="cmd-btn" title={c.command} onClick={() => type(c.command)}>
                  {c.label}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
      <div className="term-screen" ref={scrollRef} onClick={() => window.getSelection()?.isCollapsed && inputRef.current?.focus()}>
        {!entries.length && <p className="term-line muted">Type a command and press Enter. Tab completes, ↑ ↓ browse history.</p>}
        {entries.map((s, i) =>
          s.step && 'command' in s.step ? (
            <div key={i} className="term-entry">
              <div className="term-line">
                <span className="prompt">{s.prompt}</span> {s.step.command}
              </div>
              {s.output.map((l, j) => (
                <div key={j} className={`term-line tone-${l.tone ?? 'out'}`}>
                  {l.text || ' '}
                </div>
              ))}
            </div>
          ) : (
            <div key={i} className={`term-line ${s.exitCode ? 'tone-err' : 'muted'}`}>
              {s.step && 'github' in s.step
                ? `🌐 on GitHub: ${describeAction(s.step.actor, s.step.github)}${s.exitCode ? ` (refused: ${s.output[0]?.text})` : ''}`
                : s.step && 'hub' in s.step
                  ? `🐳 on the registry: ${describeHubAction(s.step.actor, s.step.hub)}${s.exitCode ? ` (refused: ${s.output[0]?.text})` : ''}`
                  : `✎ saved ${s.step && 'edit' in s.step ? relative(machine.cwd, s.step.edit) : ''} in the editor`}
            </div>
          ),
        )}
        <div className="term-line term-input-line">
          <span className="prompt">{prompt(machine)}</span>
          <input
            ref={inputRef}
            className="term-input"
            value={draft.text}
            onChange={(e) => {
              setDraft({ text: e.target.value, nonce: 0 })
              setOptions([])
            }}
            onKeyDown={onKey}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            aria-label="Terminal input"
          />
        </div>
        {options.length > 0 && <div className="term-line muted">{options.join('   ')}</div>}
      </div>
      <div className="term-suggest">
        {rewound && <span className="rewound-note">⏪ You rewound time: a new command continues from here.</span>}
        {chips.map((c) => (
          <button key={c.command} className="cmd-chip" title={c.why} onClick={() => type(c.command, c.select)}>
            {c.command}
          </button>
        ))}
      </div>
    </div>
  )
}
