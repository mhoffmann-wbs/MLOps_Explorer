import { MISSION_INDEX } from '../../content/chapters'
import { COMMAND_DOCS } from '../../content/commands'

export const missionTitle = (id: string) => MISSION_INDEX.find((m) => m.id === id)?.title ?? id

/** A short chip label: the command itself, or the key for Dockerfile and workflow entries. */
export function commandLabel(id: string): string {
  const doc = COMMAND_DOCS.find((d) => d.id === id)
  if (!doc || /^(git|docker|ruff|pip|ssh)-|^[a-z]+$/.test(id)) return id.replace(/-/g, ' ')
  return doc.usage.split('\n')[0].replace(/\s*<.*$/, '').slice(0, 28)
}

/** The first mission not completed yet (or the first one, when everything is done). */
export const nextMission = (completed: string[]) => MISSION_INDEX.find((m) => !completed.includes(m.id)) ?? MISSION_INDEX[0]
