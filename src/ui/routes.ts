import { useEffect, useState } from 'react'

// Hash routing (#/workspace/git-1-hello), so deep links work on GitHub Pages without server rewrites.
export const ROUTES = [
  { id: 'home', label: 'Home' },
  { id: 'map', label: 'Map' },
  { id: 'learn', label: 'Learn' },
  { id: 'workspace', label: 'Missions' },
  { id: 'cheatsheet', label: 'Cheat sheet' },
] as const

/** Earlier sections, so old bookmarks still land somewhere sensible (GitHub, Actions and Docker were views inside the workspace). */
const ALIASES: Record<string, (typeof ROUTES)[number]['id']> = { overview: 'map', github: 'workspace', actions: 'workspace', docker: 'workspace' }

export type RouteId = (typeof ROUTES)[number]['id']

export interface Route {
  id: RouteId
  /** Second path segment, e.g. a mission id. */
  param?: string
}

export function parseRoute(hash: string): Route {
  const [first, second] = hash.replace(/^#\/?/, '').split('/')
  const id = ROUTES.find((r) => r.id === first)?.id ?? ALIASES[first] ?? 'home'
  return second ? { id, param: decodeURIComponent(second) } : { id }
}

export const href = (id: RouteId, param?: string) => `#/${id}${param ? `/${encodeURIComponent(param)}` : ''}`

export function useRoute(): [Route, (id: RouteId) => void] {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash))
  useEffect(() => {
    const onChange = () => setRoute(parseRoute(window.location.hash))
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return [route, (id) => (window.location.hash = `/${id}`)]
}
