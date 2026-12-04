import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { CHAPTERS } from '../../content/chapters'
import { COMMAND_DOCS, demosOf, type CommandDoc } from '../../content/commands'
import { href } from '../routes'
import './cheatsheet.css'

// The demos pull in the whole simulation engine, so they load only when someone opens an example.
const MiniDemo = lazy(() => import('./MiniDemo').then((m) => ({ default: m.MiniDemo })))

const chapterTitle = (id: string) => CHAPTERS.find((c) => c.id === id)?.title ?? id

/** Every word the student typed must appear somewhere in the entry. */
function matches(doc: CommandDoc, query: string): boolean {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!terms.length) return true
  const text = [doc.id, doc.group, doc.usage, doc.summary, ...(doc.flags ?? []).flatMap((f) => [f.flag, f.text])].join(' ').toLowerCase()
  return terms.every((t) => text.includes(t))
}

function groupsOf(docs: CommandDoc[]): [string, CommandDoc[]][] {
  const groups = new Map<string, CommandDoc[]>()
  for (const d of docs) groups.set(d.group, [...(groups.get(d.group) ?? []), d])
  return [...groups]
}

export function CheatSheet({ docId }: { docId?: string }) {
  const [query, setQuery] = useState('')
  const [chapter, setChapter] = useState<string | null>(null)

  const shown = useMemo(() => COMMAND_DOCS.filter((d) => matches(d, query) && (!chapter || d.chapter === chapter)), [query, chapter])
  const groups = useMemo(() => groupsOf(shown), [shown])
  const target = COMMAND_DOCS.find((d) => d.id === docId)

  // A deep link (#/cheatsheet/git-push) clears the filters (so the entry is listed), scrolls to it and highlights it.
  const [linked, setLinked] = useState(docId)
  if (docId !== linked) {
    setLinked(docId)
    setQuery('')
    setChapter(null)
  }
  useEffect(() => {
    if (!target) return
    const t = window.setTimeout(() => document.getElementById(`cmd-${target.id}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 50)
    return () => window.clearTimeout(t)
  }, [target])

  return (
    <div className="cheatsheet">
      <header className="cs-head">
        <h2>Cheat sheet</h2>
        <p className="muted">
          Every command this simulation understands, with its flags and a small before/after example. The examples are run by the same engine as the terminal, so
          they show exactly what really happens.
        </p>
        <input
          type="search"
          className="cs-search"
          placeholder="Search commands, flags or words like “undo”…"
          aria-label="Search the cheat sheet"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="cs-chips" role="group" aria-label="Filter by chapter">
          <button className={`cs-chip${chapter === null ? ' on' : ''}`} aria-pressed={chapter === null} onClick={() => setChapter(null)}>
            All
          </button>
          {CHAPTERS.map((c) => (
            <button key={c.id} className={`cs-chip${chapter === c.id ? ' on' : ''}`} aria-pressed={chapter === c.id} onClick={() => setChapter(chapter === c.id ? null : c.id)}>
              {c.title}
            </button>
          ))}
        </div>
        <p className="cs-count muted" aria-live="polite">
          {shown.length} of {COMMAND_DOCS.length} entries
        </p>
      </header>

      {!shown.length && <p className="card cs-empty-result">Nothing matches. Try a shorter search or clear the chapter filter.</p>}

      {groups.map(([group, docs]) => (
        <section key={group} className="cs-group" aria-labelledby={`cs-group-${group}`}>
          <h3 id={`cs-group-${group}`} className="section-title">
            {group}
          </h3>
          <div className="cs-cards">
            {docs.map((doc) => (
              <DocCard key={doc.id} doc={doc} highlighted={doc.id === target?.id} />
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

function DocCard({ doc, highlighted }: { doc: CommandDoc; highlighted: boolean }) {
  const demos = demosOf(doc)
  const [open, setOpen] = useState(highlighted && demos.length > 0)

  // Following a link to this entry opens its example.
  const [wasHighlighted, setWasHighlighted] = useState(highlighted)
  if (highlighted !== wasHighlighted) {
    setWasHighlighted(highlighted)
    if (highlighted && demos.length) setOpen(true)
  }

  return (
    <article id={`cmd-${doc.id}`} className={`card cs-card${highlighted ? ' cs-highlight' : ''}`}>
      <div className="cs-card-head">
        <code className="cs-usage">{doc.usage}</code>
        {doc.chapter && <span className="chip">{chapterTitle(doc.chapter)}</span>}
      </div>
      <p className="cs-summary">{doc.summary}</p>

      {doc.flags && (
        <table className="cs-flags">
          <caption className="cs-sr">Flags and options</caption>
          <tbody>
            {doc.flags.map((f) => (
              <tr key={f.flag}>
                <th scope="row">
                  <code>{f.flag}</code>
                </th>
                <td>{f.text}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {doc.notes && (
        <ul className="cs-notes">
          {doc.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}

      <div className="cs-actions">
        {demos.length > 0 && (
          <button className={`btn${open ? ' active' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Hide example' : 'Show example'}
          </button>
        )}
        <a className="btn" href={href('workspace')}>
          Try in sandbox
        </a>
      </div>

      {open && (
        <Suspense fallback={<p className="muted">Running the example…</p>}>
          <MiniDemo demos={demos} />
        </Suspense>
      )}
    </article>
  )
}
