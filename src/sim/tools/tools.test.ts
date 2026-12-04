import { describe, expect, it } from 'vitest'
import { CLEAN_PY, CLEAN_PY_MESSY, FORECAST_PY, PYPROJECT, REQUIREMENTS_DEV, TEST_CLEAN_PY } from '../project/files'
import { Session, starterSession } from '../testkit'
import { format } from './format'

/** Project with tests, a venv with everything installed, and a repository. */
function ready(clean = CLEAN_PY.good): Session {
  const s = starterSession()
  s.edit('src/clean.py', clean)
  s.edit('src/forecast.py', FORECAST_PY)
  s.edit('tests/test_clean.py', TEST_CLEAN_PY)
  s.edit('requirements.txt', REQUIREMENTS_DEV)
  s.ok('git init && echo ".env\n.venv/" > .gitignore && git add . && git commit -m "chore: start"')
  s.ok('python -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt')
  return s
}

describe('python environments', () => {
  it('creates and activates a venv, and installs into it', () => {
    const s = starterSession()
    expect(s.fails('pytest')).toBe('command not found: pytest')
    s.ok('python -m venv .venv')
    s.ok('source .venv/bin/activate')
    expect(s.last!.world.machines.you.python?.active).toBe('/home/you/weather-cleaner/.venv')
    s.ok('pip install pytest')
    expect(s.ok('pip list')).toContain('pytest  ')
    s.ok('deactivate')
    expect(s.fails('pytest')).toBe('command not found: pytest')
  })

  it('fails the whole install on a misspelled requirement', () => {
    const s = starterSession()
    s.edit('requirements.txt', 'panda\npytest\n')
    const out = s.fails('pip install -r requirements.txt')
    expect(out).toContain('ERROR: Could not find a version that satisfies the requirement panda (from -r requirements.txt (line 1)) (from versions: none)')
    expect(out).toContain('ERROR: No matching distribution found for panda')
    expect(s.machine.python?.envs.base.packages.pytest).toBeUndefined()
  })

  it('creates and activates conda environments', () => {
    const s = starterSession()
    expect(s.ok('conda create -n weather python=3.11 -y')).toContain('$ conda activate weather')
    s.ok('conda activate weather')
    s.ok('conda install pytest pandas -y')
    expect(s.ok('conda env list')).toMatch(/weather\s+\*/)
    expect(s.machine.python?.envs.weather.packages.pandas).toBe('2.2.3')
  })
})

describe('pytest', () => {
  it('reports a failing assertion with introspection', () => {
    const s = ready(CLEAN_PY.buggyConversion)
    const out = s.fails('pytest')
    expect(out).toContain('tests/test_clean.py .F.')
    expect(out).toContain('>       assert to_celsius(212, "F") == pytest.approx(100)')
    expect(out).toContain('E       assert 324.0 == 100 ± 1.0e-04')
    expect(out).toContain("E        +  where 324.0 = to_celsius(212, 'F')")
    expect(out).toContain('FAILED tests/test_clean.py::test_boiling_point_in_fahrenheit - assert 324.0 == 100 ± 1.0e-04')
    expect(out).toMatch(/=+ 1 failed, 2 passed in [\d.]+s =+$/)
    expect(s.last!.exitCode).toBe(1)
  })

  it('runs parametrized tests, fixtures, raises, skip and xfail', () => {
    const s = ready()
    s.edit(
      'tests/test_more.py',
      `import pytest

from src.clean import to_celsius
from src.forecast import moving_average


@pytest.fixture
def week():
    return [4.0, 5.0, 6.0, 9.0]


@pytest.mark.parametrize("value, unit, expected", [(32, "F", 0), (212, "F", 100), (-40, "F", -40), (21, "C", 21)])
def test_to_celsius(value, unit, expected):
    assert to_celsius(value, unit) == pytest.approx(expected)


def test_moving_average(week):
    assert moving_average(week) == 6.7


def test_unknown_unit():
    with pytest.raises(ValueError, match="Unknown unit"):
        to_celsius(300, "K")


@pytest.mark.skip(reason="Kelvin support is coming")
def test_kelvin():
    assert to_celsius(273.15, "K") == 0


@pytest.mark.xfail(reason="sensor ST04 does not exist yet")
def test_missing_station():
    assert moving_average([]) == 0
`,
    )
    const out = s.ok('pytest -v')
    expect(out).toContain('tests/test_more.py::test_to_celsius[32-F-0] PASSED')
    expect(out).toContain('tests/test_more.py::test_to_celsius[-40-F--40] PASSED')
    expect(out).toContain('tests/test_more.py::test_moving_average PASSED')
    expect(out).toContain('tests/test_more.py::test_kelvin SKIPPED')
    expect(out).toContain('tests/test_more.py::test_missing_station XFAIL')
    expect(out).toMatch(/9 passed, 1 skipped, 1 xfailed/)
    expect(s.ok('pytest -k "unknown or kelvin"')).toMatch(/1 passed, 1 skipped, 9 deselected/)
    expect(s.fails('pytest tests/nope.py')).toContain('No such file')
  })

  it('stops at the first failure with -x', () => {
    const s = ready(CLEAN_PY.buggyConversion)
    s.edit('tests/test_a.py', 'def test_a():\n    assert 1 == 2\n\n\ndef test_b():\n    assert 2 == 3\n')
    const out = s.fails('pytest -x tests/test_a.py')
    expect(out).toContain('stopping after 1 failures')
    expect(out).toMatch(/1 failed in/)
  })

  it('reports pandas-dependent tests as not simulated, never as passed', () => {
    const s = ready()
    s.edit('tests/test_pandas.py', 'from src.clean import load_readings\n\n\ndef test_load():\n    df = load_readings("data/raw_readings.csv")\n    assert len(df) == 10\n')
    const out = s.ok('pytest tests/test_pandas.py')
    expect(out).toContain('tests/test_pandas.py ?')
    expect(out).toContain('NOT SIMULATED tests/test_pandas.py::test_load - pandas.read_csv() is not simulated in this app')
    expect(out).toMatch(/1 not simulated in/)
  })

  it('stops at collection errors (missing packages, bad imports)', () => {
    const s = starterSession()
    s.edit('src/clean.py', CLEAN_PY.good)
    s.edit('tests/test_clean.py', TEST_CLEAN_PY)
    s.ok('pip install pytest')
    const out = s.fails('pytest')
    expect(out).toContain('ERROR collecting tests/test_clean.py')
    expect(out).toContain("E   ModuleNotFoundError: No module named 'pandas'")
    expect(out).toContain('Interrupted: 1 error during collection')
    expect(s.last!.exitCode).toBe(2)
  })

  it('measures line coverage', () => {
    const s = ready()
    const out = s.ok('pytest --cov=src --cov-report=term-missing')
    expect(out).toMatch(/src\/clean\.py\s+\d+\s+\d+\s+\d+%\s+[\d, -]+/)
    expect(out).toMatch(/src\/forecast\.py\s+(\d+)\s+\1\s+0%/)
    expect(out).toContain('TOTAL')
  })
})

describe('ruff', () => {
  function messy(): Session {
    const s = ready(CLEAN_PY_MESSY)
    return s
  }

  it('finds the default problems and explains fixability', () => {
    const s = messy()
    const out = s.fails('ruff check .')
    expect(out).toContain('src/clean.py:2:8: F401 [*] `os` imported but unused')
    expect(out).toContain('src/clean.py:43:5: F841 Local variable `debug_rows` is assigned to but never used')
    expect(out).toContain('Found 2 errors.')
    expect(out).toContain('[*] 1 fixable with the `--fix` option (1 hidden fix can be enabled with the `--unsafe-fixes` option).')
    expect(s.ok('ruff rule F841')).toContain('# unused-variable (F841)')
  })

  it('fixes what is safe, then the configured rules find more', () => {
    const s = messy()
    expect(s.fails('ruff check . --fix')).toContain('Found 2 errors (1 fixed, 1 remaining).')
    expect(s.file('src/clean.py')).not.toContain('import os')
    s.edit('pyproject.toml', PYPROJECT)
    const out = s.fails('ruff check .')
    expect(out).toContain('T201 `print` found')
    expect(out).toContain('I001 [*] Import block is un-sorted or un-formatted')
    expect(out).toContain('src/forecast.py:')
  })

  it('respects noqa comments', () => {
    const s = ready()
    s.edit('pyproject.toml', PYPROJECT)
    s.edit('src/forecast.py', FORECAST_PY.replace('    print(f"Tomorrow', '    print(f"Tomorrow').replace('°C")\n', '°C")  # noqa: T201\n'))
    expect(s.ok('ruff check .')).toBe('All checks passed!')
  })

  it('checks, previews and applies formatting', () => {
    const s = messy()
    const check = s.fails('ruff format . --check')
    expect(check).toContain('Would reformat: src/clean.py')
    expect(check).toContain('1 file would be reformatted, 2 files already formatted')
    const diff = s.fails('ruff format . --diff')
    expect(diff).toContain("-    if unit=='F':")
    expect(diff).toContain('+    if unit == "F":')
    expect(s.ok('ruff format .')).toBe('1 file reformatted, 2 files left unchanged')
    expect(s.ok('ruff format . --check')).toBe('3 files already formatted')
  })

  it('formats idempotently, including long calls and magic trailing commas', () => {
    const cfg = { lineLength: 88, quoteStyle: 'double' as const }
    const src = `import pytest
@pytest.mark.parametrize('value, unit, expected', [(32, 'F', 0), (212, 'F', 100), (-40, 'F', -40), (21, 'C', 21), (50, 'F', 10)])
def test_x(value,unit,expected):
    result=to_celsius( value , unit )
    data = {'a':1,'b':[1,2,],}
    assert result==pytest.approx( expected ) # compare
    return x**2 + y[1:3] , -z , f(*args, **kwargs)
`
    const once = format(src, cfg)
    expect(format(once, cfg)).toBe(once)
    expect(once).toContain('def test_x(value, unit, expected):')
    expect(once).toContain('    result = to_celsius(value, unit)')
    expect(once).toContain('    data = {\n        "a": 1,\n        "b": [\n            1,\n            2,\n        ],\n    }')
    expect(once).toContain('    assert result == pytest.approx(expected)  # compare')
    expect(once).toContain('    return x**2 + y[1:3], -z, f(*args, **kwargs)')
    expect(once).toContain('import pytest\n\n\n@pytest.mark.parametrize(\n    "value, unit, expected",')
    for (const f of [CLEAN_PY.good, FORECAST_PY, TEST_CLEAN_PY]) expect(format(f, cfg)).toBe(f)
  })
})

describe('running the project', () => {
  it('cleans the data with the student\'s conversion, and forecasts', () => {
    const s = ready(CLEAN_PY.buggyConversion)
    s.ok('python src/clean.py --output data/clean.csv')
    expect(s.file('data/clean.csv')).toContain('ST02,2026-03-01 06:00,13.680000000000001,C,85.0')
    s.edit('src/clean.py', CLEAN_PY.good)
    s.ok('python src/clean.py')
    expect(s.ok('python src/forecast.py --station ST01')).toBe('Tomorrow at ST01: 7.0 °C')
    expect(s.fails('python src/forecast.py')).toContain('error: the following arguments are required: --station')
    expect(s.fails('python src/forecast.py --station ST09')).toContain('ValueError: No readings for station ST09')
  })

  it('runs plain scripts and shows tracebacks', () => {
    const s = starterSession()
    s.edit('hello.py', 'def greet(name):\n    return f"Hello, {name}!"\n\n\nprint(greet("club"))\nprint(1 / 0)\n')
    const out = s.fails('python hello.py')
    expect(out).toContain('Hello, club!')
    expect(out).toContain('Traceback (most recent call last):')
    expect(out).toContain('ZeroDivisionError: division by zero')
  })
})

describe('pre-commit', () => {
  it('blocks commits that fail ruff', () => {
    const s = ready()
    s.ok('pip install pre-commit')
    s.edit('.pre-commit-config.yaml', 'repos:\n  - repo: https://github.com/astral-sh/ruff-pre-commit\n    rev: v0.8.4\n    hooks:\n      - id: ruff\n      - id: ruff-format\n')
    expect(s.ok('pre-commit install')).toBe('pre-commit installed at .git/hooks/pre-commit')
    s.edit('src/clean.py', 'import os\n' + CLEAN_PY.good)
    s.ok('git add .')
    const out = s.fails('git commit -m "feat: oops"')
    expect(out).toMatch(/ruff\.+Failed/)
    expect(out).toContain('src/clean.py:1:8: F401 [*] `os` imported but unused')
    s.edit('src/clean.py', CLEAN_PY.good)
    s.ok('git add .')
    // Only the config file is staged now: no Python files for the hooks to check.
    expect(s.ok('git commit -m "chore: add pre-commit"')).toMatch(/ruff\.+\(no files to check\)Skipped/)
    s.edit('src/clean.py', CLEAN_PY.good + '\n\ndef double(x):\n    return 2 * x\n')
    s.ok('git add src/clean.py')
    expect(s.ok('git commit -m "feat: double"')).toMatch(/ruff\.+Passed/)
  })
})
