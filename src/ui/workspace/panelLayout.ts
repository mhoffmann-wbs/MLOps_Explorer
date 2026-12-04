// Which laptop-view panel sits in which grid slot. Students and presenters can drag panels to swap them; the
// arrangement is remembered per browser.
import { useState } from 'react'

export const SLOTS = ['graph', 'trees', 'terminal', 'files'] as const
export type Slot = (typeof SLOTS)[number]

const KEY = 'mlops-explorer:layout'
const DEFAULT: Record<Slot, Slot> = { graph: 'graph', trees: 'trees', terminal: 'terminal', files: 'files' }

function load(): Record<Slot, Slot> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Record<Slot, Slot> | null
    // Only accept a complete permutation of the slots.
    if (saved && SLOTS.every((s) => SLOTS.includes(saved[s])) && new Set(Object.values(saved)).size === SLOTS.length) return saved
  } catch {
    /* storage unavailable or corrupt */
  }
  return DEFAULT
}

export function usePanelLayout() {
  const [layout, setLayout] = useState(load)
  const store = (next: Record<Slot, Slot>) => {
    setLayout(next)
    try {
      localStorage.setItem(KEY, JSON.stringify(next))
    } catch {
      /* storage unavailable */
    }
  }
  /** Puts `panel` where `target` is, and `target` where `panel` was. */
  const swap = (panel: Slot, target: Slot) => {
    if (panel !== target) store({ ...layout, [panel]: layout[target], [target]: layout[panel] })
  }
  /** Moves a panel to the next slot (the keyboard alternative to dragging). */
  const cycle = (panel: Slot) => {
    const next = SLOTS[(SLOTS.indexOf(layout[panel]) + 1) % SLOTS.length]
    swap(panel, SLOTS.find((p) => layout[p] === next)!)
  }
  const isDefault = SLOTS.every((s) => layout[s] === s)
  return { layout, swap, cycle, reset: () => store(DEFAULT), isDefault }
}
