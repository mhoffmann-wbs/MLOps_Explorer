import { useEffect, useState } from 'react'

// Hash routing (#/workspace), so deep links work on GitHub Pages without server rewrites.
export const ROUTES = [
  { id: 'overview', label: 'Overview' },
  { id: 'workspace', label: 'Workspace' },
  { id: 'github', label: 'GitHub' },
  { id: 'actions', label: 'Actions' },
  { id: 'docker', label: 'Docker' },
  { id: 'cheatsheet', label: 'Cheat sheet' },
] as const

export type RouteId = (typeof ROUTES)[number]['id']

export function parseRoute(hash: string): RouteId {
  const id = hash.replace(/^#\/?/, '').split(/[/?]/)[0]
  return ROUTES.find((r) => r.id === id)?.id ?? 'overview'
}

export function useRoute(): [RouteId, (id: RouteId) => void] {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash))
  useEffect(() => {
    const onChange = () => setRoute(parseRoute(window.location.hash))
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return [route, (id) => (window.location.hash = `/${id}`)]
}
