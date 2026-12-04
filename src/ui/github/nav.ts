// Pages of the GitHub look-alike, and their fake URLs.

export type RepoTab = 'code' | 'commits' | 'pulls' | 'actions' | 'settings'
export type PrTab = 'conversation' | 'commits' | 'files'

export type GhPage =
  | { kind: 'home' }
  | { kind: 'new-repo' }
  | { kind: 'keys' }
  | { kind: 'repo'; repo: string; tab: RepoTab; branch?: string; path?: string }
  | { kind: 'compare'; repo: string; base?: string; head?: { repo: string; branch: string } }
  | { kind: 'pr'; repo: string; number: number; tab: PrTab }
  | { kind: 'run'; repo: string; id: number; job?: string }

export function urlOf(p: GhPage): string {
  switch (p.kind) {
    case 'home':
      return 'github.com'
    case 'new-repo':
      return 'github.com/new'
    case 'keys':
      return 'github.com/settings/keys'
    case 'repo': {
      const branch = p.branch ? `/tree/${p.branch}${p.path ? `/${p.path}` : ''}` : ''
      return `github.com/${p.repo}${p.tab === 'code' ? branch : p.tab === 'pulls' ? '/pulls' : `/${p.tab}`}`
    }
    case 'compare':
      return `github.com/${p.repo}/compare${p.head ? `/${p.base ?? 'main'}...${p.head.repo.split('/')[0]}:${p.head.branch}` : ''}`
    case 'pr':
      return `github.com/${p.repo}/pull/${p.number}${p.tab === 'conversation' ? '' : `/${p.tab}`}`
    case 'run':
      return `github.com/${p.repo}/actions/runs/${p.id}${p.job ? `/job/${p.job}` : ''}`
  }
}

/** Notice links like `ada/weather-cleaner/pull/2` or `ada/weather-cleaner/commits/main`. */
export function pageFromLink(link: string): GhPage {
  const [owner, name, kind, arg, id] = link.split('/')
  const repo = `${owner}/${name}`
  if (kind === 'actions' && arg === 'runs' && id) return { kind: 'run', repo, id: Number(id) }
  if (kind === 'actions') return { kind: 'repo', repo, tab: 'actions' }
  if (kind === 'pull' && arg) return { kind: 'pr', repo, number: Number(arg), tab: 'conversation' }
  if (kind === 'commits') return { kind: 'repo', repo, tab: 'commits', branch: arg }
  return { kind: 'repo', repo, tab: 'code' }
}
