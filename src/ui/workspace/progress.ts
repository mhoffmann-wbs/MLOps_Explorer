// Where the workspace keeps its state in localStorage, and a light reader for the overview's progress (it must not
// import the simulation, so the landing page stays small).
export const WORKSPACE_KEY = 'mlops-explorer:workspace:v1'

/** Ids of the missions completed so far. */
export function loadCompleted(): string[] {
  try {
    const raw = localStorage.getItem(WORKSPACE_KEY)
    if (raw) return (JSON.parse(raw) as { completed?: string[] }).completed ?? []
  } catch {
    /* storage unavailable or corrupt */
  }
  return []
}
