import { describe, expect, it } from 'vitest'
import { CLEAN_PY, CLEAN_PY_LOAD_ONLY, FORECAST_PY } from '../project/files'
import { parse } from './parser'
import { PySyntaxError } from './tokenize'

describe('python parser', () => {
  it.each([
    ['clean.py', CLEAN_PY.good],
    ['clean.py (buggy)', CLEAN_PY.buggyConversion],
    ['clean.py (load only)', CLEAN_PY_LOAD_ONLY],
    ['forecast.py', FORECAST_PY],
  ])('parses %s', (_, src) => {
    expect(parse(src).body.length).toBeGreaterThan(1)
  })

  it('parses tests with decorators, comprehensions, f-strings, with and lambdas', () => {
    const src = `import pytest
from src.clean import to_celsius, is_plausible


@pytest.fixture
def readings():
    return [{"t": 4.2, "u": "C"}, {"t": 39.6, "u": "F"}]


@pytest.mark.parametrize("value, unit, expected", [
    (32, "F", 0),   # freezing
    (212, "F", 100),
])
def test_to_celsius(value, unit, expected):
    assert to_celsius(value, unit) == pytest.approx(expected)


def test_raises():
    with pytest.raises(ValueError, match="unit"):
        to_celsius(1, "K")
    xs = [r["t"] for r in readings() if r["u"] == "C"]
    f = lambda x, *a, k=1, **kw: x
    print(f"{xs[0]:.1f} {xs!r} {{literal}}", end="")
    a, *rest = 1, 2, 3
    x = y if (z := 3) else None
    d = {k: v for k, v in {"a": 1}.items()}
    s = xs[1:2], xs[::-1]
`
    const mod = parse(src)
    expect(mod.body.map((s) => s.k)).toEqual(['import', 'from', 'def', 'def', 'def'])
  })

  it.each([
    ['if x\n    pass\n', "expected ':'"],
    ['def f(:\n    pass\n', 'invalid syntax'],
    ['x = (1,\n', ''],
    ['  x = 1\n', 'unexpected indent'],
    ['f() = 3\n', "cannot assign to function call"],
    ['s = "open\n', 'unterminated string literal'],
  ])('reports a syntax error for %j', (src, message) => {
    expect(() => parse(src)).toThrow(PySyntaxError)
    if (message) expect(() => parse(src)).toThrow(message)
  })
})
