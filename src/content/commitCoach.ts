// The conventional-commits coach: friendly feedback on a commit message's subject line.
// Rules follow conventionalcommits.org plus the habits the course teaches (imperative mood, short, specific).

export const COMMIT_TYPES: Record<string, string> = {
  feat: 'a new feature',
  fix: 'a bug fix',
  docs: 'documentation only',
  style: 'formatting, no code change',
  refactor: 'restructuring without changing behaviour',
  perf: 'a performance improvement',
  test: 'adding or fixing tests',
  build: 'build system or dependencies',
  ci: 'CI configuration (workflow files)',
  chore: 'maintenance that fits nowhere else',
  data: 'adding or updating data files',
  revert: 'undoing an earlier commit',
}

/** Common near-misses and what the student probably meant. */
const ALIASES: Record<string, string> = {
  feature: 'feat',
  features: 'feat',
  bugfix: 'fix',
  hotfix: 'fix',
  bug: 'fix',
  doc: 'docs',
  tests: 'test',
  testing: 'test',
  refactoring: 'refactor',
  config: 'chore',
  deps: 'build',
}

const VAGUE = new Set(['update', 'updates', 'updated', 'change', 'changes', 'changed', 'fix', 'fixes', 'stuff', 'things', 'wip', 'misc', 'minor', 'test', 'tmp', 'asdf', 'commit', 'save', 'work', 'code', 'files', 'more'])

export type Verdict = 'great' | 'ok' | 'improve'

export interface Coaching {
  verdict: Verdict
  /** The conventional type, when the subject has one. */
  type?: string
  scope?: string
  breaking?: boolean
  /** Short tips, most important first. */
  tips: string[]
}

const HEADER = /^(\w+)(?:\(([\w./-]+)\))?(!)?:(\s*)(.*)$/

export function coachCommitMessage(message: string): Coaching {
  const subject = message.split('\n')[0].trim()
  const tips: string[] = []
  const m = HEADER.exec(subject)
  let description = subject
  let type: string | undefined
  let scope: string | undefined
  let breaking = false
  let serious = false

  if (!m) {
    tips.push('Start with a type and a colon, e.g. `feat: …`, `fix: …`, `docs: …`, `chore: …` or `data: …`, so everyone can scan the history.')
    serious = true
  } else {
    const word = m[1].toLowerCase()
    description = m[5]
    scope = m[2]
    breaking = !!m[3]
    if (word in COMMIT_TYPES) {
      type = word
      if (m[1] !== word) tips.push(`Write the type in lower case: \`${word}:\`.`)
    } else {
      const alias = ALIASES[word]
      tips.push(alias ? `\`${m[1]}\` is not a conventional type; you probably mean \`${alias}:\`.` : `\`${m[1]}\` is not a conventional type. Use one of ${Object.keys(COMMIT_TYPES).map((t) => `\`${t}\``).join(', ')}.`)
      serious = true
    }
    if (m[4] !== ' ' && description) tips.push('Put exactly one space after the colon.')
  }

  const words = description.toLowerCase().replace(/[.!]+$/, '').split(/\s+/).filter(Boolean)
  if (!words.length) {
    tips.push('Add a description after the type: what does this commit do?')
    serious = true
  } else if (words.every((w) => VAGUE.has(w)) || description.length < 6) {
    tips.push('Be specific: say *what* changed, e.g. `fix: convert Fahrenheit with 5/9`. "update" or "changes" tells your teammates nothing.')
    serious = true
  } else {
    const first = words[0]
    if (first in IMPERATIVE) tips.push(`Use the imperative mood, as if giving an order: "${IMPERATIVE[first]} …", not "${first} …".`)
    else if (/^\w{3,}(ed|ing)$/.test(first) && !['need', 'embed', 'feed', 'seed', 'speed', 'shed', 'bring', 'string'].includes(first))
      tips.push(`Use the imperative mood, as if giving an order ("add", "fix", "remove"), not "${first} …".`)
    if (/^[A-Z][a-z]/.test(description)) tips.push('Conventional commits usually start the description in lower case.')
    if (/[.]$/.test(description)) tips.push('Leave out the full stop at the end of the subject.')
  }
  if (subject.length > 72) {
    tips.push(`The subject has ${subject.length} characters; keep it under 72 (about 50 is ideal) and put details in the body.`)
    serious = true
  } else if (subject.length > 50 && !tips.length) {
    tips.push(`${subject.length} characters is fine; around 50 reads best in \`git log --oneline\`.`)
  }

  const verdict: Verdict = serious ? 'improve' : tips.length ? 'ok' : 'great'
  return { verdict, type, scope, breaking, tips }
}

const IMPERATIVE: Record<string, string> = {
  added: 'add', adding: 'add', fixed: 'fix', fixing: 'fix', removed: 'remove', removing: 'remove', updated: 'update',
  updating: 'update', changed: 'change', changing: 'change', created: 'create', creating: 'create', renamed: 'rename',
  moved: 'move', deleted: 'delete', improved: 'improve', implemented: 'implement', refactored: 'refactor', cleaned: 'clean',
  converted: 'convert', merged: 'merge', bumped: 'bump', corrected: 'correct', replaced: 'replace', introduced: 'introduce',
}
