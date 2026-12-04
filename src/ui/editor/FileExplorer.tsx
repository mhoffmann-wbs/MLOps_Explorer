import { useMemo, useState } from 'react'
import { findRepo } from '../../sim/git/repo'
import { isDir } from '../../sim/shell/fs'
import type { Machine } from '../../sim/types'
import { treeRows, type FileRow } from '../workspace/trees'
import './explorer.css'

interface Props {
  machine: Machine
  /** Folder shown as the root (the project folder). */
  root: string
  openPath: string | null
  open: (absPath: string) => void
  create: (absPath: string) => void
}

interface Node {
  name: string
  path: string
  dir: boolean
  children: Node[]
}

function buildTree(m: Machine, root: string): Node[] {
  const top: Node = { name: '', path: root, dir: true, children: [] }
  const paths = [...Object.keys(m.files), ...Object.keys(m.dirs)].filter((p) => p.startsWith(root + '/'))
  for (const p of paths.sort()) {
    const parts = p.slice(root.length + 1).split('/')
    let node = top
    parts.forEach((part, i) => {
      const path = `${root}/${parts.slice(0, i + 1).join('/')}`
      let child = node.children.find((c) => c.name === part)
      if (!child) {
        child = { name: part, path, dir: i < parts.length - 1 || isDir(m, path), children: [] }
        node.children.push(child)
      }
      node = child
    })
  }
  const sort = (n: Node) => {
    n.children.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))
    n.children.forEach(sort)
  }
  sort(top)
  return top.children
}

export function FileExplorer({ machine, root, openPath, open, create }: Props) {
  const tree = useMemo(() => buildTree(machine, root), [machine, root])
  const states = useMemo(() => {
    const repo = findRepo(machine, root)
    const map = new Map<string, FileRow['work']>()
    if (repo) for (const r of treeRows(machine, repo)) map.set(`${repo.root}/${r.path}`, r.work)
    return map
  }, [machine, root])
  // Folders the user toggled. Dot-folders (.venv, …) start collapsed, everything else expanded.
  const [toggled, setToggled] = useState<Set<string>>(new Set())
  const isCollapsed = (n: Node) => (n.name.startsWith('.') ? !toggled.has(n.path) : toggled.has(n.path))
  const [naming, setNaming] = useState(false)
  const [newName, setNewName] = useState('')

  const render = (nodes: Node[], depth: number) =>
    nodes.map((n) => (
      <li key={n.path}>
        <button
          className={'fx-item' + (n.path === openPath ? ' active' : '') + (n.dir ? ' dir' : ` work-${states.get(n.path) ?? 'none'}`)}
          style={{ paddingLeft: 8 + depth * 14 }}
          onClick={() => {
            if (!n.dir) return open(n.path)
            const next = new Set(toggled)
            if (next.has(n.path)) next.delete(n.path)
            else next.add(n.path)
            setToggled(next)
          }}
        >
          {n.dir ? (isCollapsed(n) ? '▸ ' : '▾ ') : ''}
          {n.name}
          {n.dir ? '/' : ''}
        </button>
        {n.dir && !isCollapsed(n) && <ul>{render(n.children, depth + 1)}</ul>}
      </li>
    ))

  return (
    <div className="fx">
      <div className="fx-head">
        <span className="section-title">{root.slice(root.lastIndexOf('/') + 1)}/</span>
        <button className="btn small" onClick={() => setNaming(true)} title="New file">
          + file
        </button>
      </div>
      {naming && (
        <form
          className="fx-new"
          onSubmit={(e) => {
            e.preventDefault()
            const name = newName.trim().replace(/^\/+/, '')
            if (name) create(`${root}/${name}`)
            setNaming(false)
            setNewName('')
          }}
        >
          <input
            autoFocus
            placeholder="src/new_file.py"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onBlur={() => setNaming(false)}
          />
        </form>
      )}
      <ul className="fx-tree">{render(tree, 0)}</ul>
    </div>
  )
}
