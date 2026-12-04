import { useEffect, useMemo, useState } from 'react'
import { MAP_EDGES, MAP_NODES, MAP_SIZE, MAP_ZONES, NODE_H, NODE_W, nodeById, type MapEdge } from '../../content/map'
import type { Packet } from './packets'
import './overview.css'

/** Milliseconds a packet takes to travel one edge. */
const HOP_MS = 750

interface Props {
  packets: Packet[]
  /** Changes whenever the packets should (re)start. */
  nonce: number
  selected?: string | null
  onSelect?: (id: string) => void
  /** Missions done / total per node. */
  progress?: Record<string, { done: number; total: number }>
  compact?: boolean
}

type Point = [number, number]

/** Where the ray from a node's centre towards `toward` leaves the node's box. */
function exitPoint(cx: number, cy: number, toward: Point): Point {
  const dx = toward[0] - cx
  const dy = toward[1] - cy
  if (!dx && !dy) return [cx, cy]
  const t = Math.min(dx ? NODE_W / 2 / Math.abs(dx) : Infinity, dy ? NODE_H / 2 / Math.abs(dy) : Infinity)
  return [cx + dx * t, cy + dy * t]
}

interface Geometry {
  d: string
  label: Point
  /** Points along the edge, for packets: [x, y, distance from the start]. */
  samples: [number, number, number][]
}

function withDistances(points: Point[]): Geometry['samples'] {
  let dist = 0
  return points.map((p, i) => {
    if (i) dist += Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1])
    return [p[0], p[1], dist]
  })
}

function edgeGeometry(e: MapEdge): Geometry {
  const g = shape(e)
  return e.labelAt ? { ...g, label: e.labelAt } : g
}

function shape(e: MapEdge): Geometry {
  const a = nodeById(e.from)
  const b = nodeById(e.to)
  if (e.via?.length) {
    const pts: Point[] = [exitPoint(a.x, a.y, e.via[0]), ...e.via, exitPoint(b.x, b.y, e.via[e.via.length - 1])]
    const mid = pts[Math.floor(pts.length / 2)]
    const prev = pts[Math.floor(pts.length / 2) - 1]
    return { d: 'M' + pts.map((p) => p.join(' ')).join(' L'), label: [(mid[0] + prev[0]) / 2, (mid[1] + prev[1]) / 2], samples: withDistances(pts) }
  }
  const bend = e.bend ?? 0
  const mx = (a.x + b.x) / 2
  const my = (a.y + b.y) / 2
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1
  // Control point pushed sideways (to the left of travel for a positive bend).
  const c: Point = [mx + ((b.y - a.y) / len) * bend * 2, my - ((b.x - a.x) / len) * bend * 2]
  const p1 = exitPoint(a.x, a.y, c)
  const p2 = exitPoint(b.x, b.y, c)
  const at = (t: number): Point => [(1 - t) ** 2 * p1[0] + 2 * (1 - t) * t * c[0] + t * t * p2[0], (1 - t) ** 2 * p1[1] + 2 * (1 - t) * t * c[1] + t * t * p2[1]]
  return {
    d: `M${p1.join(' ')} Q${c.join(' ')} ${p2.join(' ')}`,
    // Labels of short, flat edges sit just above the line so they do not run into the nodes.
    label: Math.abs(p2[0] - p1[0]) > 3 * Math.abs(p2[1] - p1[1]) ? [at(0.5)[0], at(0.5)[1] - 9] : at(0.5),
    samples: withDistances(Array.from({ length: 25 }, (_, i) => at(i / 24))),
  }
}

/** The point a fraction `f` of the way along an edge. */
function pointAt(samples: Geometry['samples'], f: number): Point {
  const target = f * samples[samples.length - 1][2]
  const i = Math.max(1, samples.findIndex((s) => s[2] >= target))
  const [x0, y0, d0] = samples[i - 1]
  const [x1, y1, d1] = samples[i]
  const t = d1 > d0 ? (target - d0) / (d1 - d0) : 0
  return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]
}

function useReducedMotion() {
  return useMemo(() => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches, [])
}

/** Elapsed milliseconds since `nonce` last changed, ticking every frame until `until`. */
function useClock(nonce: number, until: number): number {
  const [t, setT] = useState(Infinity)
  useEffect(() => {
    if (!until) return
    const start = performance.now()
    let frame = requestAnimationFrame(function tick(now) {
      setT(now - start)
      if (now - start < until) frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [nonce, until])
  return t
}

export function FlowMap({ packets, nonce, selected, onSelect, progress, compact }: Props) {
  const geometry = useMemo(() => Object.fromEntries(MAP_EDGES.map((e) => [e.id, edgeGeometry(e)])), [])
  const reduced = useReducedMotion()
  const total = packets.length ? (Math.max(...packets.map((p) => p.hop)) + 1) * HOP_MS + 900 : 0
  const t = useClock(nonce, total)

  // With reduced motion, edges just light up instead of carrying packets.
  const live = packets.filter((p) => t >= p.hop * HOP_MS && t < (p.hop + 1) * HOP_MS + (reduced ? 1500 : 250))
  const activeEdges = new Set(live.map((p) => p.edge))
  const hot = new Set(
    packets.filter((p) => t >= (p.hop + 1) * HOP_MS - 80 && t < (p.hop + 1) * HOP_MS + 700).map((p) => MAP_EDGES.find((e) => e.id === p.edge)!.to),
  )

  return (
    <svg
      className={'flow-map' + (compact ? ' compact' : '')}
      viewBox={`0 0 ${MAP_SIZE.w} ${MAP_SIZE.h}`}
      role="img"
      aria-label="Overview map: from the working directory on your laptop through GitHub and GitHub Actions to Docker Hub"
    >
      <defs>
        <marker id="flow-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0 0 L10 5 L0 10 z" className="flow-arrowhead" />
        </marker>
      </defs>

      {MAP_ZONES.map((z) => (
        <g key={z.label} className={`flow-zone cat-${z.category}`}>
          <rect x={z.x} y={z.y} width={z.w} height={z.h} rx={14} />
          <text x={z.x + 12} y={z.y + 20}>
            {z.label}
          </text>
        </g>
      ))}

      {MAP_EDGES.map((e) => (
        <g key={e.id} className={'flow-edge' + (activeEdges.has(e.id) ? ' active' : '')}>
          <path
            d={geometry[e.id].d}
            markerEnd="url(#flow-arrow)"
          />
          {e.label && !compact && (
            <text x={geometry[e.id].label[0]} y={geometry[e.id].label[1]} className="flow-edge-label">
              {e.label}
            </text>
          )}
        </g>
      ))}

      {MAP_NODES.map((n) => {
        const p = progress?.[n.id]
        const complete = !!p && p.total > 0 && p.done === p.total
        return (
          <g
            key={n.id}
            className={`flow-node cat-${n.category}` + (selected === n.id ? ' selected' : '') + (hot.has(n.id) ? ' hot' : '')}
            transform={`translate(${n.x - NODE_W / 2} ${n.y - NODE_H / 2})`}
            role="button"
            tabIndex={onSelect ? 0 : -1}
            aria-label={`${n.label}: ${n.sub}`}
            aria-pressed={selected === n.id}
            onClick={() => onSelect?.(n.id)}
            onKeyDown={(ev) => {
              if (ev.key === 'Enter' || ev.key === ' ') {
                ev.preventDefault()
                onSelect?.(n.id)
              }
            }}
          >
            <rect width={NODE_W} height={NODE_H} rx={9} />
            <text x={NODE_W / 2} y={compact ? 30 : 22} className="flow-node-label">
              {n.label}
            </text>
            {!compact && (
              <text x={NODE_W / 2} y={38} className="flow-node-sub">
                {n.sub}
              </text>
            )}
            {p && p.total > 0 && !compact && (
              <g className={'flow-progress' + (complete ? ' complete' : '')} transform={`translate(${NODE_W - 4} 4)`}>
                <circle r={9} />
                <text y={3.5}>{complete ? '✓' : `${p.done}/${p.total}`}</text>
              </g>
            )}
          </g>
        )
      })}

      {!reduced &&
        live.map((p, i) => {
          const f = Math.min(1, Math.max(0, (t - p.hop * HOP_MS) / HOP_MS))
          const eased = f < 0.5 ? 2 * f * f : 1 - (-2 * f + 2) ** 2 / 2
          const [cx, cy] = pointAt(geometry[p.edge].samples, eased)
          return <circle key={`${p.edge}-${i}`} className={`flow-packet tone-${p.tone}`} cx={cx} cy={cy} r={compact ? 9 : 7} />
        })}
    </svg>
  )
}
