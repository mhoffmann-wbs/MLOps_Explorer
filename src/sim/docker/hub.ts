// What people do on the registry website (a Docker Hub look-alike): sign up, create access tokens, create repositories.
// STUB: signatures agreed between engine and UI; the implementation replaces the bodies.
import type { SimEvent, World } from '../types'

export type HubAction =
  | { type: 'hub-signup'; login: string; password: string }
  | { type: 'hub-create-token'; name: string; scope: 'read' | 'read-write' | 'read-write-delete' }
  | { type: 'hub-revoke-token'; name: string }
  | { type: 'hub-create-repo'; name: string; private?: boolean; description?: string }
  | { type: 'hub-set-visibility'; repo: string; private: boolean }

export interface HubResult {
  world: World
  /** Set when the registry refused (world unchanged). */
  error?: string
  events: SimEvent[]
  /** `hub-create-token`: the new token's value (shown once). */
  created?: string
}

export function describeHubAction(actor: string, a: HubAction): string {
  return `${actor} ${a.type.replace('hub-', '').replace('-', ' ')}`
}

export function applyHub(world: World, actor: string, action: HubAction): HubResult {
  void actor, action
  return { world, error: 'The registry is not implemented yet.', events: [] }
}
