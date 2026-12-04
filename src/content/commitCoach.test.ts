import { describe, expect, it } from 'vitest'
import { MISSIONS } from '../sim/missions'
import { tokenize } from '../sim/shell/tokenize'
import { coachCommitMessage } from './commitCoach'

describe('commit coach', () => {
  it('praises a good conventional message', () => {
    expect(coachCommitMessage('fix: convert Fahrenheit with 5/9 instead of 9/5')).toEqual({ verdict: 'great', type: 'fix', scope: undefined, breaking: false, tips: [] })
    const c = coachCommitMessage('feat(forecast)!: drop the --days option')
    expect(c).toMatchObject({ verdict: 'great', type: 'feat', scope: 'forecast', breaking: true })
  })

  it('asks for a type', () => {
    const c = coachCommitMessage('convert Fahrenheit correctly')
    expect(c.verdict).toBe('improve')
    expect(c.tips[0]).toMatch(/Start with a type/)
  })

  it('suggests the right type for near-misses', () => {
    expect(coachCommitMessage('feature: add forecast').tips[0]).toMatch(/you probably mean `feat:`/)
    expect(coachCommitMessage('Fix: handle missing values').tips[0]).toMatch(/lower case: `fix:`/)
  })

  it('flags vague, past-tense, capitalised, long and dotted subjects', () => {
    expect(coachCommitMessage('fix: update').verdict).toBe('improve')
    expect(coachCommitMessage('chore: stuff').tips[0]).toMatch(/Be specific/)
    expect(coachCommitMessage('feat: added the forecast script').tips).toContain('Use the imperative mood, as if giving an order: "add …", not "added …".')
    expect(coachCommitMessage('feat: Add the forecast script').tips[0]).toMatch(/lower case/)
    expect(coachCommitMessage('docs: explain the setup.').tips[0]).toMatch(/full stop/)
    const long = coachCommitMessage('feat: ' + 'a very long description '.repeat(4))
    expect(long.verdict).toBe('improve')
    expect(long.tips.at(-1)).toMatch(/keep it under 72/)
  })

  it('wants one space after the colon', () => {
    expect(coachCommitMessage('fix:convert units').tips).toContain('Put exactly one space after the colon.')
  })

  it('only looks at the subject line', () => {
    expect(coachCommitMessage('fix: convert units\n\nThe old formula used 9/5.').verdict).toBe('great')
  })

  it("never scolds the missions' own reference commits", () => {
    let checked = 0
    for (const m of MISSIONS) {
      for (const step of m.solution) {
        if (typeof step !== 'string' || !/\bgit commit\b/.test(step)) continue
        for (const seg of tokenize(step, { HOME: '/home/you', PWD: '/home/you', USER: 'you', vars: {} })) {
          const i = seg.argv.findIndex((a) => a === '-m' || a === '-am')
          if (seg.argv[1] !== 'commit' || i === -1) continue
          const c = coachCommitMessage(seg.argv[i + 1])
          checked++
          expect(c.verdict, `${m.id}: ${seg.argv[i + 1]} → ${c.tips.join(' ')}`).not.toBe('improve')
        }
      }
    }
    expect(checked).toBeGreaterThan(20)
  })
})
