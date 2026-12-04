import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { findRepo } from '../../sim/git/repo'
import { PROJECT_ROOT } from '../../sim/missions/runner'
import { isDir } from '../../sim/shell/fs'
import { relative } from '../../sim/util/path'
import { FileExplorer } from '../editor/FileExplorer'
import { CommitGraph } from '../graph/CommitGraph'
import { DockerView } from '../docker/DockerView'
import { RegistryView, type HubPage } from '../registry/RegistryView'
import { GitHubView } from '../github/GitHubView'
import { pageFromLink, type GhPage } from '../github/nav'
import { MissionPanel } from './MissionPanel'
import { templateSelection } from './suggestions'
import { Terminal, type Draft } from './Terminal'
import { ThreeTrees } from './ThreeTrees'
import { TimeMachine } from './TimeMachine'
import { useWorkspace } from './useWorkspace'
import './workspace.css'

// CodeMirror is large: load the editor only when a file is opened.
const Editor = lazy(() => import('../editor/Editor').then((m) => ({ default: m.Editor })))

function useStoredFlag(key: string, initial: boolean): [boolean, (b: boolean) => void] {
  const [value, setValue] = useState(() => {
    try {
      const v = localStorage.getItem(key)
      return v === null ? initial : v === '1'
    } catch {
      return initial
    }
  })
  const set = (b: boolean) => {
    setValue(b)
    try {
      localStorage.setItem(key, b ? '1' : '0')
    } catch {
      /* storage unavailable */
    }
  }
  return [value, set]
}

export function Workspace({ missionId, initialView = 'laptop' }: { missionId?: string; initialView?: 'laptop' | 'github' | 'actions' | 'docker' }) {
  const ws = useWorkspace(missionId)
  const { world, machineId, session } = ws
  const machine = world.machines[machineId]
  const repo = findRepo(machine)
  const [draft, setDraft] = useState<Draft>({ text: '', nonce: 0 })
  // The open file: the user's choice, unless a later `code <file>` command asked for another one.
  const [chosen, setChosen] = useState<{ path: string | null; at: number }>({ path: null, at: -1 })
  let openPath = chosen.path
  for (let i = chosen.at + 1; i <= session.cursor; i++) {
    for (const e of session.snapshots[i]?.events ?? []) if (e.type === 'open-editor') openPath = e.path
  }
  const setOpenPath = (path: string | null) => setChosen({ path, at: session.cursor })
  const [showButtons, setShowButtons] = useStoredFlag('mlops-explorer:buttons', true)
  const [view, setView] = useState<'laptop' | 'github' | 'docker' | 'registry'>(initialView === 'actions' ? 'github' : initialView)
  const [ghPage, setGhPage] = useState<GhPage>(() => {
    // The top-level Actions tab opens the Actions tab of the student's own repository (or the GitHub home if there is none yet).
    const mine = initialView === 'actions' ? Object.values(world.github.repos).find((r) => r.owner === ws.actor) : undefined
    return mine ? { kind: 'repo', repo: `${mine.owner}/${mine.name}`, tab: 'actions' } : { kind: 'home' }
  })
  const [hubPage, setHubPage] = useState<HubPage>({ kind: 'home' })
  const toasts = ws.snap.events.flatMap((e) => (e.type === 'notice' ? [e.notice] : []))
  const showOnGitHub = (page: GhPage) => {
    setGhPage(page)
    setView('github')
  }

  // Opening a mission via the URL (#/workspace/<id>).
  useEffect(() => {
    if (missionId && (ws.mode.kind !== 'mission' || ws.mode.id !== missionId)) ws.setMode({ kind: 'mission', id: missionId })
    // Only react to URL changes, not to mode changes made inside the workspace.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [missionId])

  const type = (text: string, select = templateSelection(text)) => setDraft({ text, select, nonce: Date.now() })
  const root = repo?.root ?? (isDir(machine, PROJECT_ROOT) ? PROJECT_ROOT : machine.home)
  const visible = useMemo(() => session.snapshots.slice(0, session.cursor + 1), [session])

  return (
    <div className="workspace">
      <MissionPanel
        mode={ws.mode}
        setMode={(m) => {
          ws.setMode(m)
          setOpenPath(null)
          setGhPage({ kind: 'home' })
          window.history.replaceState(null, '', m.kind === 'mission' ? `#/workspace/${m.id}` : '#/workspace')
        }}
        goals={ws.goals}
        completed={ws.completed}
        hintsShown={ws.hintsShown}
        revealHint={ws.revealHint}
        reset={() => {
          ws.reset()
          setOpenPath(null)
        }}
        type={type}
        applyEdit={(step) => {
          const path = step.edit.startsWith('/') ? step.edit : `${machine.cwd}/${step.edit}`
          const before = machine.files[path] ?? ''
          ws.saveFile(path, typeof step.content === 'function' ? step.content(before) : step.content)
          setOpenPath(path)
        }}
        runGithub={(action) => {
          ws.github(typeof action === 'function' ? action(ws.snap.state) : action)
          setView('github')
        }}
        typeFor={(command) => type(command(ws.snap.state))}
        runHub={(action) => {
          ws.hub(typeof action === 'function' ? action(ws.snap.state) : action)
        }}
        switchMachine={ws.setMachine}
      />

      <div className={`ws-main view-${view === 'docker' || view === 'registry' ? 'github' : view}`}>
        <div className="ws-bar">
          <div className="segmented" role="tablist">
            <button role="tab" aria-selected={view === 'laptop'} className={view === 'laptop' ? 'active' : ''} onClick={() => setView('laptop')}>
              💻 Laptop
            </button>
            <button role="tab" aria-selected={view === 'github'} className={view === 'github' ? 'active' : ''} onClick={() => setView('github')}>
              🌐 GitHub
            </button>
            <button role="tab" aria-selected={view === 'docker'} className={view === 'docker' ? 'active' : ''} onClick={() => setView('docker')}>
              🐳 Docker
            </button>
            <button role="tab" aria-selected={view === 'registry'} className={view === 'registry' ? 'active' : ''} onClick={() => setView('registry')}>
              📦 Registry
            </button>
          </div>
          {toasts.length > 0 && (
            <div className="toasts">
              {toasts.map((n, i) => (
                <button key={i} className="toast" onClick={() => showOnGitHub(n.link ? pageFromLink(n.link) : { kind: 'home' })}>
                  🔔 {n.text}
                </button>
              ))}
            </div>
          )}
        </div>

        {view === 'github' && (
          <section className="card ws-github">
            <GitHubView
              world={world}
              actor={ws.actor}
              setActor={ws.mode.kind === 'sandbox' ? ws.setActor : undefined}
              act={ws.github}
              page={ghPage}
              setPage={setGhPage}
              type={type}
            />
          </section>
        )}

        {view === 'docker' && (
          <section className="card ws-github">
            <DockerView world={world} machineId={machineId} type={type} />
          </section>
        )}

        {view === 'registry' && (
          <section className="card ws-github">
            <RegistryView world={world} actor={ws.actor} act={ws.hub} type={type} page={hubPage} setPage={setHubPage} />
          </section>
        )}

        {view === 'laptop' && (
          <>
            <section className="card ws-graph">
              <h2 className="card-title">
                Commit graph
                {repo && <span className="muted"> · {repo.head.type === 'branch' ? `on ${repo.head.name}` : 'detached HEAD'}</span>}
              </h2>
              <CommitGraph repo={repo} type={type} />
            </section>

            <section className="card ws-trees">
              <h2 className="card-title">The three trees</h2>
              <ThreeTrees machine={machine} repo={repo} type={type} open={setOpenPath} />
            </section>
          </>
        )}

        <section className="card ws-terminal">
          <Terminal
            machine={machine}
            snapshots={visible}
            draft={draft}
            setDraft={setDraft}
            onRun={ws.run}
            machines={Object.values(world.machines)}
            setMachine={ws.setMachine}
            showButtons={showButtons}
            setShowButtons={setShowButtons}
            rewound={session.cursor < session.snapshots.length - 1}
          />
        </section>

        {view === 'laptop' && (
          <section className="card ws-files">
            <FileExplorer
              machine={machine}
              root={root}
              openPath={openPath}
              open={setOpenPath}
              create={(path) => {
                if (!(path in machine.files)) ws.saveFile(path, '')
                setOpenPath(path)
              }}
            />
            {openPath ? (
              <Suspense fallback={<div className="editor-empty muted">Loading editor…</div>}>
                <Editor
                  path={openPath}
                  name={relative(root, openPath)}
                  content={machine.files[openPath]}
                  onSave={(content) => ws.saveFile(openPath, content)}
                  onClose={() => setOpenPath(null)}
                  type={type}
                />
              </Suspense>
            ) : (
              <div className="editor-empty muted">Open a file on the left to edit it. Saving writes it to the working directory.</div>
            )}
          </section>
        )}

        <section className="card ws-time">
          <TimeMachine session={session} rewindTo={ws.rewindTo} />
        </section>
      </div>
    </div>
  )
}
