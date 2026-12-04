import { useEffect, useRef, useState } from 'react'
import { containerById, engineOf, formatSize, imageRows, shortId } from '../../sim/docker'
import type { BuildRecord, BuildStep, Container, Machine, World } from '../../sim/types'
import { formatRelative } from '../../sim/util/time'
import './docker.css'

interface Props {
  world: World
  machineId: string
  /** Types a command into the terminal (the student presses Enter). */
  type: (command: string) => void
}

type Sub = { world: World; type: (command: string) => void; machine: Machine }

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

export function DockerView({ world, machineId, type }: Props) {
  const machine = world.machines[machineId]
  const engine = engineOf(machine)
  const attached = machine.attached ? containerById(machine, machine.attached) : undefined

  return (
    <div className="dk">
      {attached || machine.attached ? (
        <div className="dk-banner attached">
          🐳 You are inside container <b>{attached?.name ?? machine.attached}</b>. The terminal prompt changed; type <code>exit</code> to get back to your laptop.
        </div>
      ) : null}
      {!engine.running ? (
        <div className="dk-banner off">
          <div>
            <b>Docker Desktop is not running.</b>
            <div className="muted">Every docker command needs the engine (the daemon). Start it, wait a moment, then try again.</div>
          </div>
          <button className="btn primary" onClick={() => type('open -a Docker')}>
            Type: open -a Docker
          </button>
        </div>
      ) : (
        <div className="dk-banner on">
          <span className="dk-dot" /> Docker Engine running · {Object.keys(engine.images).length} images · {engine.containers.filter((c) => c.status === 'running').length}{' '}
          running containers · {Object.keys(engine.volumes).length} volumes
        </div>
      )}
      <BuildPanel machine={machine} world={world} type={type} />
      <Images machine={machine} world={world} type={type} />
      <Containers machine={machine} world={world} type={type} />
      <Volumes machine={machine} />
    </div>
  )
}

function dockerfileLines(machine: Machine, build?: BuildRecord): string[] | null {
  const candidates = [build ? `${build.context}/Dockerfile` : '', `${machine.cwd}/Dockerfile`].filter(Boolean)
  for (const p of candidates) if (p in machine.files) return machine.files[p].split('\n')
  return null
}

function BuildPanel({ machine, type }: Sub) {
  const build = engineOf(machine).lastBuild
  const lines = dockerfileLines(machine, build)
  const stamp = build ? `${build.time}:${build.steps.length}` : ''
  // Replay the "layers appear one by one" animation whenever a new build shows up.
  const seen = useRef(stamp)
  const [anim, setAnim] = useState(0)
  useEffect(() => {
    if (stamp && stamp !== seen.current && !reducedMotion()) setAnim((n) => n + 1)
    seen.current = stamp
  }, [stamp])

  const firstRebuilt = build ? build.steps.findIndex((s) => s.status === 'built' || s.status === 'failed') : -1
  const stages = build ? [...new Set(build.steps.map((s) => s.stage))] : []
  const multi = stages.length > 1
  const maxSize = Math.max(1, ...(build?.steps.map((s) => s.size) ?? [1]))
  const total = build?.steps.reduce((n, s) => n + s.size, 0) ?? 0
  const secs = build?.steps.reduce((n, s) => n + s.seconds, 0) ?? 0
  const lineStatus = new Map<number, BuildStep['status']>()
  build?.steps.forEach((s) => lineStatus.set(s.line, s.status))

  return (
    <section className="dk-section">
      <h3>
        Build: Dockerfile ↔ layers
        {build && (
          <span className="muted">
            {' '}
            · {build.tags.join(', ') || 'untagged'}
          </span>
        )}
      </h3>
      {!build ? (
        <p className="muted">
          No build yet. Run <button className="dk-cmd" onClick={() => type('docker build -t weather-cleaner .')}>docker build -t weather-cleaner .</button> in the project folder: every
          Dockerfile instruction becomes one layer, and unchanged layers come from the cache.
        </p>
      ) : (
        <div className="dk-build">
          <div className="dk-dockerfile" aria-label="Dockerfile">
            <div className="dk-pane-title">Dockerfile</div>
            {lines ? (
              lines.map((l, i) => (
                <div key={i} className={`dk-line ${lineStatus.get(i + 1) ?? ''}`}>
                  <span className="dk-ln">{i + 1}</span>
                  <code>{l || ' '}</code>
                </div>
              ))
            ) : (
              <p className="muted">Dockerfile not found in {build.context}.</p>
            )}
          </div>
          <div className="dk-layers" key={anim}>
            <div className="dk-pane-title">
              Layer stack <span className="muted">· context sent: {formatSize(build.contextSize)}</span>
            </div>
            {stages.map((stage) => (
              <div key={stage} className={multi ? 'dk-stage' : ''}>
                {multi && <div className="dk-stage-title">Stage: {stage}</div>}
                {build.steps.map((s, i) =>
                  s.stage !== stage ? null : (
                    <div key={i}>
                      {i === firstRebuilt && firstRebuilt > 0 && <div className="dk-invalid">↓ cache invalidated from here: this layer and everything after it is rebuilt</div>}
                      <div className={`dk-step ${s.status}`} style={{ animationDelay: `${i * 90}ms` }}>
                        <span className="dk-badge">{s.status === 'cached' ? 'CACHED' : s.status === 'built' ? 'built' : s.status === 'failed' ? 'FAILED' : 'skipped'}</span>
                        <code className="dk-instr" title={s.instruction}>
                          {s.instruction}
                        </code>
                        <span className="dk-secs">{s.seconds.toFixed(1)}s</span>
                        <span className="dk-size">{s.size > 0 ? formatSize(s.size) : '–'}</span>
                        <span className="dk-bar">
                          <span style={{ width: `${(s.size / maxSize) * 100}%` }} />
                        </span>
                      </div>
                    </div>
                  ),
                )}
              </div>
            ))}
            <div className="dk-sum muted">
              {build.ok ? `✔ built ${build.image ? shortId(build.image) : ''}` : '✖ build failed'} · {build.steps.length} steps · {formatSize(total)} · {secs.toFixed(1)}s
            </div>
            {build.error && <pre className="dk-error">{build.error}</pre>}
          </div>
        </div>
      )}
    </section>
  )
}

function Images({ machine, world, type }: Sub) {
  const rows = imageRows(machine)
  const max = Math.max(1, ...rows.map((r) => r.image.size))
  return (
    <section className="dk-section">
      <h3>Images</h3>
      {!rows.length ? (
        <p className="muted">No images yet. Build one, or pull one from a registry.</p>
      ) : (
        <div className="dk-table-wrap">
          <table className="dk-table">
            <thead>
              <tr>
                <th>Repository</th>
                <th>Tag</th>
                <th>Image id</th>
                <th>Created</th>
                <th>Size</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const dangling = r.repository === '<none>'
                const ref = dangling ? shortId(r.image.id) : `${r.repository}:${r.tag}`
                return (
                  <tr key={`${r.image.id}${ref}${i}`} className={dangling ? 'dangling' : ''}>
                    <td>{r.repository}</td>
                    <td>{r.tag}</td>
                    <td>
                      <code>{shortId(r.image.id)}</code>
                    </td>
                    <td>{formatRelative(r.image.created, world.clock)}</td>
                    <td className="dk-size-cell">
                      <span className="dk-bar wide">
                        <span style={{ width: `${(r.image.size / max) * 100}%` }} />
                      </span>
                      {formatSize(r.image.size)}
                    </td>
                    <td className="dk-actions">
                      <button className="btn small" onClick={() => type(`docker run ${ref}`)}>
                        run
                      </button>
                      <button className="btn small" onClick={() => type(`docker history ${ref}`)}>
                        history
                      </button>
                      <button className="btn small" onClick={() => type(`docker rmi ${ref}`)}>
                        rmi
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function Containers({ machine, world, type }: Sub) {
  const list = engineOf(machine).containers
  const projects = [...new Set(list.map((c) => c.compose?.project ?? ''))].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)))
  return (
    <section className="dk-section">
      <h3>Containers</h3>
      {!list.length && <p className="muted">No containers. A container is a running (or finished) instance of an image.</p>}
      {projects.map((p) => (
        <div key={p} className={p ? 'dk-project' : ''}>
          {p && <div className="dk-stage-title">Compose project: {p}</div>}
          <div className="dk-cards">
            {list
              .filter((c) => (c.compose?.project ?? '') === p)
              .map((c) => (
                <ContainerCard key={c.id} c={c} clock={world.clock} type={type} />
              ))}
          </div>
        </div>
      ))}
    </section>
  )
}

function ContainerCard({ c, clock, type }: { c: Container; clock: number; type: (s: string) => void }) {
  const [open, setOpen] = useState(false)
  const running = c.status === 'running'
  const ports = Object.entries(c.ports)
  return (
    <div className={`dk-card ${c.status}`}>
      <div className="dk-card-head">
        <b>{c.name}</b>
        <span className={`dk-status ${c.status}`}>{running ? 'running' : c.status === 'exited' ? `exited (${c.exitCode})` : c.status}</span>
      </div>
      <div className="dk-meta">
        <span>
          image <code>{c.imageRef}</code>
        </span>
        <span>
          id <code>{shortId(c.id)}</code>
        </span>
        <span>created {formatRelative(c.created, clock)}</span>
        <span>
          command <code>{c.command.join(' ') || '(none)'}</code>
        </span>
        {c.compose && <span>service {c.compose.service}</span>}
      </div>
      {ports.length > 0 && (
        <div className="dk-ports">
          {ports.map(([cport, host]) => (
            <span key={cport} className="chip">
              localhost:{host} → container {cport.replace('/tcp', '')}
            </span>
          ))}
        </div>
      )}
      {c.mounts.length > 0 && (
        <div className="dk-mounts">
          <div className="dk-pane-title">Mounts</div>
          {c.mounts.map((m, i) => (
            <div key={i} className="dk-mount">
              <span className={`dk-mount-end host ${m.kind}`} title={m.kind === 'bind' ? 'Folder on your laptop' : 'Docker volume'}>
                {m.kind === 'bind' ? '💻' : '🗄'} {m.source}
              </span>
              <span className="dk-link" aria-label="is the same folder as">
                ⟷
              </span>
              <span className="dk-mount-end cont" title="Path inside the container">
                🐳 {m.target}
              </span>
            </div>
          ))}
        </div>
      )}
      <button className="dk-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? '▾' : '▸'} Logs ({c.logs.length} lines)
      </button>
      {open && (
        <pre className="dk-logs">
          {c.logs.length ? c.logs.map((l, i) => <div key={i} className={l.tone ? `tone-${l.tone}` : ''}>{l.text || ' '}</div>) : '(no output)'}
        </pre>
      )}
      <div className="dk-actions">
        <button className="btn small" onClick={() => type(`docker logs ${c.name}`)}>
          logs
        </button>
        {!running && (
          <button className="btn small" onClick={() => type(`docker start ${c.name}`)}>
            start
          </button>
        )}
        {running && (
          <button className="btn small" onClick={() => type(`docker stop ${c.name}`)}>
            stop
          </button>
        )}
        <button className="btn small" onClick={() => type(`docker rm ${c.name}`)}>
          rm
        </button>
      </div>
    </div>
  )
}

function Volumes({ machine }: { machine: Machine }) {
  const vols = Object.values(engineOf(machine).volumes)
  return (
    <section className="dk-section">
      <h3>Volumes</h3>
      {!vols.length ? (
        <p className="muted">No volumes. A volume keeps data after the container that wrote it is removed.</p>
      ) : (
        <ul className="dk-vols">
          {vols.map((v) => (
            <li key={v.name}>
              🗄 <b>{v.name}</b> <span className="muted">· {Object.keys(v.files).length} files</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
