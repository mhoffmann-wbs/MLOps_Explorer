import { useEffect, useRef } from 'react'

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))

/** ◀ ▶ for the presenter: arrow keys, and PageUp/PageDown, which is what presentation clickers send. */
export function usePresenterKeys(enabled: boolean, prev: () => void, next: () => void) {
  const handlers = useRef({ prev, next })
  useEffect(() => {
    handlers.current = { prev, next }
  })
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || typing(e.target)) return
      if (e.key === 'ArrowRight' || e.key === 'PageDown') handlers.current.next()
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') handlers.current.prev()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled])
}
