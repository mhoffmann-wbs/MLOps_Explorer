import { describe, expect, it } from 'vitest'
import { CLEAN_PY } from '../project/files'
import { Interpreter, NotSimulated, PyRaise } from './interp'

function interp(files: Record<string, string> = {}, installed: string[] = []) {
  return new Interpreter({
    findModule: (name) => {
      const path = name.replace(/\./g, '/') + '.py'
      return path in files ? { path, source: files[path] } : null
    },
    installed: (pkg) => installed.includes(pkg),
  })
}

/** Runs a snippet and returns what it printed. */
function run(src: string, files: Record<string, string> = {}, installed: string[] = []): string {
  const i = interp(files, installed)
  i.runModule({ path: 'main.py', source: src }, '__main__')
  return i.stdout
}

function error(src: string, files: Record<string, string> = {}, installed: string[] = []): string {
  try {
    run(src, files, installed)
  } catch (e) {
    if (e instanceof PyRaise) return `${e.exc.cls.name}: ${e.exc.message}`
    if (e instanceof NotSimulated) return `NotSimulated: ${e.message}`
    throw e
  }
  return 'no error'
}

describe('python semantics', () => {
  it.each([
    ['print(7 / 2, 7 // 2, -7 // 2, 7 % 3, -7 % 3)', '3.5 3 -4 1 2'],
    ['print(2 ** 10, 2 ** -1, 3 * 1.0, 0.1 + 0.2)', '1024 0.5 3.0 0.30000000000000004'],
    ['print(round(2.5), round(3.5), round(2.675, 2), round(7))', '2 4 2.67 7'],
    ['print(int("42"), float("1.5"), str(3.0), bool([]))', '42 1.5 3.0 False'],
    ["print(repr('it\\'s'), repr(\"a\"), [1, 'b', None, True])", '"it\'s" \'a\' [1, \'b\', None, True]'],
    ['print((1,), (1, 2), {"a": 1}, set(), {3})', "(1,) (1, 2) {'a': 1} set() {3}"],
    ['x = [1, 2, 3, 4]\nprint(x[-1], x[1:3], x[::-1], "hello"[1:4])', 'e: 4 [2, 3] [4, 3, 2, 1] ell'.slice(3)],
    ['print(f"{3.14159:.2f} {42:>5} {7:03d} {0.25:.0%} {1234567:,}")', '3.14    42 007 25% 1,234,567'],
    ['print(sorted([3, 1, 2], reverse=True), min([4, 2, 8]), max("abc"), sum([1, 2, 3]))', '[3, 2, 1] 2 c 6'],
    ['print([x * 2 for x in range(5) if x % 2 == 0], {k: v for k, v in zip("ab", [1, 2])})', "[0, 4, 8] {'a': 1, 'b': 2}"],
    ['a, *rest = [1, 2, 3]\nprint(a, rest, 1 < 2 < 3, 3 in [1, 2, 3], "b" not in "abc")', '1 [2, 3] True True False'],
    ['print("-".join(["a", "b"]), "a,b".split(","), " x ".strip(), "{}-{}".format(1, 2))', "a-b ['a', 'b'] x 1-2"],
  ])('%s', (src, out) => {
    expect(run(src).trimEnd()).toBe(out)
  })

  it('runs functions with defaults, *args, **kwargs, closures and recursion', () => {
    const src = `
def f(a, b=2, *args, c=3, **kw):
    return a + b + c + sum(args) + len(kw)

def counter():
    count = [0]
    def inc():
        count[0] += 1
        return count[0]
    return inc

def fact(n):
    return 1 if n <= 1 else n * fact(n - 1)

inc = counter()
inc()
print(f(1), f(1, 1, 1, 1, c=0, x=9), inc(), fact(5))
`
    expect(run(src).trim()).toBe('6 5 2 120')
  })

  it('raises Python exceptions with CPython messages', () => {
    expect(error('1 / 0')).toBe('ZeroDivisionError: division by zero')
    expect(error('[1][5]')).toBe('IndexError: list index out of range')
    expect(error('{"a": 1}["b"]')).toBe("KeyError: 'b'")
    expect(error('"a" + 1')).toBe('TypeError: can only concatenate str (not "int") to str')
    expect(error('undefined_name')).toBe("NameError: name 'undefined_name' is not defined")
    expect(error('def f(a, b): pass\nf(1)')).toBe("TypeError: f() missing 1 required positional argument: 'b'")
    expect(error('int("x")')).toBe("ValueError: invalid literal for int() with base 10: 'x'")
    expect(error('raise ValueError("Unknown unit: K")')).toBe('ValueError: Unknown unit: K')
    expect(error('[].foo')).toBe("AttributeError: 'list' object has no attribute 'foo'")
  })

  it('catches exceptions with try/except/finally', () => {
    const src = `
try:
    1 / 0
except (KeyError, ZeroDivisionError) as e:
    print("caught", e)
finally:
    print("done")
`
    expect(run(src)).toBe('caught division by zero\ndone\n')
  })

  it('stops infinite loops', () => {
    expect(error('while True:\n    pass')).toMatch(/NotSimulated: the code ran for too long/)
  })
})

describe('imports and libraries', () => {
  it('imports project modules and runs their functions', () => {
    const files = { 'src/clean.py': CLEAN_PY.good }
    expect(run('from src.clean import to_celsius\nprint(round(to_celsius(212, "F"), 1))', files, ['pandas'])).toBe('100.0\n')
  })

  it('reports missing packages as ModuleNotFoundError', () => {
    expect(error('import pandas as pd')).toBe("ModuleNotFoundError: No module named 'pandas'")
    expect(error('from src.nope import x')).toBe("ModuleNotFoundError: No module named 'src.nope'")
    expect(error('from math import nope')).toMatch(/ImportError: cannot import name 'nope' from 'math'/)
  })

  it('treats installed libraries as opaque: importing works, using them is not simulated', () => {
    expect(run('import pandas as pd\ndef load(p):\n    return pd.read_csv(p)\nprint("ok")', {}, ['pandas'])).toBe('ok\n')
    expect(error('import pandas as pd\npd.read_csv("x.csv")', {}, ['pandas'])).toMatch(/NotSimulated: pandas\.read_csv\(\) is not simulated/)
  })

  it('knows the math and statistics modules', () => {
    expect(run('import math, statistics\nprint(math.sqrt(16), math.isclose(0.1 + 0.2, 0.3), statistics.mean([1, 2, 3, 4]))')).toBe('4.0 True 2.5\n')
  })
})

describe('pytest helpers', () => {
  it('compares with approx and explains failing asserts', () => {
    expect(run('import pytest\nprint(0.1 + 0.2 == pytest.approx(0.3), [1.0, 2.0] == pytest.approx([1, 2.0000001]))')).toBe('True True\n')
    try {
      run('def to_c(f):\n    return (f - 32) * 9 / 5\nassert to_c(212) == 100')
    } catch (e) {
      expect(e).toBeInstanceOf(PyRaise)
      expect((e as PyRaise).exc.detail).toEqual(['assert 324.0 == 100', '+  where 324.0 = to_c(212)'])
      return
    }
    throw new Error('expected an assertion error')
  })

  it('checks pytest.raises, including match', () => {
    const ok = `
import pytest
def f(x):
    if x < 0:
        raise ValueError(f"negative: {x}")
with pytest.raises(ValueError, match="negative"):
    f(-1)
print("ok")
`
    expect(run(ok)).toBe('ok\n')
    expect(error('import pytest\nwith pytest.raises(ValueError):\n    pass')).toBe("Failed: DID NOT RAISE <class 'ValueError'>")
    expect(error('import pytest\nwith pytest.raises(ValueError, match="x"):\n    raise ValueError("y")')).toMatch(/Regex pattern did not match/)
  })
})
