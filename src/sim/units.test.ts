import { describe, expect, it } from 'vitest'
import { diffLines, splitLines, toHunks, unifiedDiff } from './diff/lines'
import { merge3 } from './diff/merge3'
import { isIgnored } from './git/ignore'
import { tokenize } from './shell/tokenize'
import { parseArgs } from './util/args'
import { hashText } from './util/hash'
import { normalize, relative } from './util/path'
import { parseApproxDate } from './util/time'

const env = { HOME: '/home/you', PWD: '/home/you/proj', USER: 'you' }
const L = { ours: 'HEAD', theirs: 'feature' }

describe('diff', () => {
  it('finds a minimal line diff with deletions before insertions', () => {
    const ops = diffLines(['a', 'b', 'c'], ['a', 'x', 'c'])
    expect(ops.map((o) => `${o.type}:${o.text}`)).toEqual(['eq:a', 'del:b', 'ins:x', 'eq:c'])
  })

  it('builds git-style hunks with 3 lines of context', () => {
    const a = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`)
    const b = [...a]
    b[9] = 'changed'
    const [h] = toHunks(diffLines(a, b))
    expect([h.aStart, h.aLen, h.bStart, h.bLen]).toEqual([7, 7, 7, 7])
  })

  it('renders new files against /dev/null', () => {
    const out = unifiedDiff('notes.md', null, 'hello\n').map((l) => l.text)
    expect(out).toContain('new file mode 100644')
    expect(out).toContain('--- /dev/null')
    expect(out).toContain('@@ -0,0 +1 @@')
    expect(out).toContain('+hello')
  })

  it('ignores the trailing newline when splitting', () => {
    expect(splitLines('a\nb\n')).toEqual(['a', 'b'])
    expect(splitLines('')).toEqual([])
  })
})

describe('merge3', () => {
  const base = 'one\ntwo\nthree\nfour\nfive\n'

  it('merges non-overlapping changes cleanly', () => {
    const r = merge3(base, 'ONE\ntwo\nthree\nfour\nfive\n', 'one\ntwo\nthree\nfour\nFIVE\n', L)
    expect(r).toEqual({ text: 'ONE\ntwo\nthree\nfour\nFIVE\n', conflict: false })
  })

  it('marks overlapping changes as a conflict', () => {
    const r = merge3(base, 'one\nTWO (mine)\nthree\nfour\nfive\n', 'one\nTWO (theirs)\nthree\nfour\nfive\n', L)
    expect(r.conflict).toBe(true)
    expect(r.text).toBe('one\n<<<<<<< HEAD\nTWO (mine)\n=======\nTWO (theirs)\n>>>>>>> feature\nthree\nfour\nfive\n')
  })

  it('accepts identical changes on both sides', () => {
    const same = 'one\nTWO\nthree\nfour\nfive\n'
    expect(merge3(base, same, same, L)).toEqual({ text: same, conflict: false })
  })

  it('treats two different additions of a new file as add/add conflict', () => {
    const r = merge3('', 'a\n', 'b\n', L)
    expect(r.conflict).toBe(true)
  })

  it('keeps both appended blocks apart when they touch: conflict, like git', () => {
    const r = merge3(base, base + 'six\n', base + 'seven\n', L)
    expect(r.conflict).toBe(true)
    expect(r.text).toContain('<<<<<<< HEAD\nsix\n=======\nseven\n>>>>>>> feature')
  })
})

describe('tokenize', () => {
  it('handles quotes, chains and redirection', () => {
    const segs = tokenize(`git commit -m "feat: add 'x'" && echo 'a b' > out.txt; ls`, env)
    expect(segs.map((s) => s.argv)).toEqual([['git', 'commit', '-m', "feat: add 'x'"], ['echo', 'a b'], ['ls']])
    expect(segs[1]).toMatchObject({ connector: '&&', redirect: { append: false, target: 'out.txt' } })
    expect(segs[2].connector).toBe(';')
  })

  it('expands $(pwd) and $HOME, but not in single quotes', () => {
    expect(tokenize('docker run -v "$(pwd)/data:/app/data" img', env)[0].argv[3]).toBe('/home/you/proj/data:/app/data')
    expect(tokenize("echo '$HOME'", env)[0].argv[1]).toBe('$HOME')
  })

  it('rejects unmatched quotes', () => {
    expect(() => tokenize('git commit -m "oops', env)).toThrow()
  })
})

describe('gitignore', () => {
  const wt = { '.gitignore': '.env\n__pycache__/\n*.pyc\n/outputs\n!keep.pyc\n' }
  it.each([
    ['.env', true],
    ['src/__pycache__/clean.cpython-311.pyc', true],
    ['src/clean.pyc', true],
    ['keep.pyc', false],
    ['outputs/plot.png', true],
    ['src/outputs/plot.png', false],
    ['src/clean.py', false],
  ])('%s → ignored: %s', (path, ignored) => {
    expect(isIgnored(wt, path)).toBe(ignored)
  })
})

describe('utilities', () => {
  it('parses short flag clusters with values', () => {
    const a = parseArgs(['-am', 'msg', '--', 'file'], { bool: ['all'], value: ['message'], alias: { a: 'all', m: 'message' } })
    expect(a.flags.all).toBe(true)
    expect(a.values.message).toEqual(['msg'])
    expect(a.rest).toEqual(['file'])
  })

  it('hashes deterministically', () => {
    expect(hashText('abc')).toBe(hashText('abc'))
    expect(hashText('abc')).not.toBe(hashText('abd'))
    expect(hashText('abc')).toMatch(/^[0-9a-f]{40}$/)
  })

  it('normalises and relativises paths', () => {
    expect(normalize('/a/./b/../c/')).toBe('/a/c')
    expect(relative('/home/you/proj/src', '/home/you/proj/README.md')).toBe('../README.md')
  })

  it('parses relative dates', () => {
    const now = 1_000_000
    expect(parseApproxDate('10 minutes ago', now)).toBe(now - 600)
    expect(parseApproxDate('1 day ago', now)).toBe(now - 86400)
    expect(parseApproxDate('yesterday', now)).toBe(now - 86400)
    expect(parseApproxDate('nonsense', now)).toBeNull()
  })
})
