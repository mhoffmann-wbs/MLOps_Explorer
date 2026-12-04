import { describe, expect, it } from 'vitest'
import { findConflicts, resolveConflict } from './diff/conflicts'
import { laptop } from './missions/runner'
import { current, perform, replay, rewind, sessionSteps, startSession } from './session'

const start = () => ({ world: laptop(), history: [] })

describe('session / time machine', () => {
  it('records snapshots and rewinds', () => {
    let s = startSession(start())
    s = perform(s, { machine: 'you', command: 'git init' })
    s = perform(s, { machine: 'you', command: 'git add README.md' })
    expect(s.snapshots).toHaveLength(3)
    expect(current(s).prompt).toBe('you@laptop weather-cleaner %')
    s = rewind(s, 1)
    expect(Object.keys(current(s).state.world.machines.you.repos)).toHaveLength(1)
    // A new step after rewinding replaces the future.
    s = perform(s, { machine: 'you', command: 'git status' })
    expect(s.snapshots).toHaveLength(3)
    expect(sessionSteps(s).map((x) => ('command' in x ? x.command : 'edit' in x ? x.edit : 'github' in x ? x.github.type : x.hub.type))).toEqual(['git init', 'git status'])
  })

  it('replays stored steps to the same world', () => {
    let s = startSession(start())
    s = perform(s, { machine: 'you', command: 'git init && git add . && git commit -m "chore: init"' })
    s = perform(s, { machine: 'you', edit: 'README.md', content: 'changed\n' })
    const again = replay(start(), sessionSteps(s))
    expect(current(again).state.world).toEqual(current(s).state.world)
    expect(current(again).state.world.machines.you.files['/home/you/weather-cleaner/README.md']).toBe('changed\n')
  })
})

describe('conflict resolution', () => {
  const text = 'a\n<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> feature\nz\n'
  it('finds conflict blocks', () => {
    expect(findConflicts(text)).toEqual([{ start: 1, end: 5, oursLabel: 'HEAD', theirsLabel: 'feature', ours: ['mine'], theirs: ['theirs'] }])
  })
  it.each([
    ['ours', 'a\nmine\nz\n'],
    ['theirs', 'a\ntheirs\nz\n'],
    ['both', 'a\nmine\ntheirs\nz\n'],
  ] as const)('keeps %s', (choice, expected) => {
    expect(resolveConflict(text, 0, choice)).toBe(expected)
  })
})
