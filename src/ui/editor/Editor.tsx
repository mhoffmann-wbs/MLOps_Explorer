import { Compartment, EditorState } from '@codemirror/state'
import { keymap } from '@codemirror/view'
import { basicSetup, EditorView } from 'codemirror'
import { useEffect, useRef, useState } from 'react'
import { findConflicts, resolveConflict, type Resolution } from '../../sim/diff/conflicts'
import { conflictHighlighter, highlight, languageFor, theme } from './cm'
import './editor.css'

interface Props {
  path: string
  /** Display name (relative path). */
  name: string
  /** Content on disk; undefined if the file was deleted. */
  content: string | undefined
  onSave: (content: string) => void
  onClose: () => void
  /** Types a command into the terminal. */
  type: (command: string) => void
}

export function Editor({ path, name, content, onSave, onClose, type }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const language = useRef(new Compartment())
  const saveRef = useRef<() => void>(() => {})
  const [text, setText] = useState(content ?? '')
  const dirty = content !== undefined && text !== content

  // Create the editor once.
  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: content ?? '',
        extensions: [
          keymap.of([{ key: 'Mod-s', preventDefault: true, run: () => (saveRef.current(), true) }]),
          basicSetup,
          theme,
          highlight,
          conflictHighlighter,
          language.current.of(languageFor(path)),
          EditorView.updateListener.of((u) => u.docChanged && setText(u.state.doc.toString())),
        ],
      }),
    })
    view.current = v
    return () => v.destroy()
    // Created once; later path/content changes are applied by the effect below.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Switching files, or the file changing on disk (e.g. git checkout) while there are no unsaved edits: load it.
  const loaded = useRef({ path, content })
  useEffect(() => {
    const v = view.current
    if (!v) return
    const switched = loaded.current.path !== path
    const external = loaded.current.content !== content
    const unsaved = v.state.doc.toString() !== loaded.current.content
    if (switched || (external && !unsaved)) {
      v.dispatch({
        changes: { from: 0, to: v.state.doc.length, insert: content ?? '' },
        effects: language.current.reconfigure(languageFor(path)),
      })
      setText(content ?? '')
    }
    loaded.current = { path, content }
  }, [path, content])

  const save = (next = view.current?.state.doc.toString() ?? '') => onSave(next)
  useEffect(() => {
    saveRef.current = save
  })

  const resolve = (index: number, choice: Resolution) => {
    const next = resolveConflict(text, index, choice)
    view.current?.dispatch({ changes: { from: 0, to: view.current.state.doc.length, insert: next } })
    save(next)
  }

  const conflicts = findConflicts(text)

  return (
    <div className="editor">
      <div className="editor-head">
        <span className="editor-name">
          {name}
          {dirty && <span className="dirty" title="Unsaved changes"> ●</span>}
        </span>
        {content === undefined && <span className="badge warn">deleted on disk</span>}
        <button className="btn small primary" disabled={!dirty && content !== undefined} onClick={() => save()} title="Save (Ctrl/Cmd+S)">
          Save
        </button>
        <button className="btn small" onClick={onClose} aria-label="Close file">
          ✕
        </button>
      </div>
      {conflicts.length > 0 && (
        <div className="conflict-bar">
          <span>
            <b>{conflicts.length} conflict{conflicts.length > 1 ? 's' : ''}.</b> Choose what to keep, or edit the text and remove the markers.
          </span>
          {conflicts.map((c, i) => (
            <span key={i} className="conflict-actions">
              <span className="muted">#{i + 1}</span>
              <button className="btn small ours" onClick={() => resolve(i, 'ours')}>
                Keep mine ({c.oursLabel})
              </button>
              <button className="btn small theirs" onClick={() => resolve(i, 'theirs')}>
                Keep theirs ({c.theirsLabel})
              </button>
              <button className="btn small" onClick={() => resolve(i, 'both')}>
                Keep both
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="editor-host" ref={host} />
      {!conflicts.length && content !== undefined && !dirty && (
        <div className="editor-foot muted">
          Saved to the working directory. Git notices it in <button className="cmd-chip" onClick={() => type('git status')}>git status</button>
        </div>
      )}
    </div>
  )
}
