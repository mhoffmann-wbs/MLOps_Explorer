import { useEffect, useState } from 'react'

// Hash routing (#/workspace/git-1-hello), so deep links work on GitHub Pages without server rewrites.
export const ROUTES = [
  { id: 'overview', label: 'Overview' },
  { id: 'workspace', label: 'Workspace' },
  { id: 'github', label: 'GitHub' },
  { id: 'actions', label: 'Actions' },
  { id: 'docker', label: 'Docker' },
  { id: 'cheatsheet', label: 'Cheat sheet' },
] as const

export type RouteId = (typeof ROUTES)[number]['id']

export interface Route {
  id: RouteId
  /** Second path segment, e.g. a mission id. */
  param?: string
}

export function parseRoute(hash: string): Route {
  const [first, second] = hash.replace(/^#\/?/, '').split('/')
  const id = ROUTES.find((r) => r.id === first)?.id ?? 'overview'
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
