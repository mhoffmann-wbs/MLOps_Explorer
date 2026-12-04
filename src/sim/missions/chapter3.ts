// Chapter 3, Quality: testing with pytest, linting and formatting with ruff.
import { headTree } from '../git/repo'
import { CLEAN_PY, CLEAN_PY_MESSY, FORECAST_PY, PYPROJECT, REQUIREMENTS_DEV, TEST_CLEAN_PY } from '../project/files'
import { activeEnv, pythonState } from '../tools/env'
import { format } from '../tools/format'
import { lint } from '../tools/lint'
import { ruffSettings } from '../tools/ruff'
import { COMMITTED_BASE } from './chapter1'
import { goal, laptop, prepare, PROJECT_ROOT, projectRepo, ran, workingTreeClean } from './runner'
import type { Mission, MissionState } from './types'

const file = (s: MissionState, rel: string) => s.world.machines.you.files[`${PROJECT_ROOT}/${rel}`]
const testFiles = (s: MissionState) =>
  Object.entries(s.world.machines.you.files)
    .filter(([p]) => p.startsWith(`${PROJECT_ROOT}/tests/`) && p.endsWith('.py'))
    .map(([, text]) => text)

const projectWithTests = (clean: string) => [
  ...COMMITTED_BASE,
  { edit: 'src/clean.py', content: clean },
  { edit: 'src/forecast.py', content: FORECAST_PY },
  { edit: 'tests/test_clean.py', content: TEST_CLEAN_PY },
  { edit: 'requirements.txt', content: REQUIREMENTS_DEV },
  'git add .',
  'git commit -m "test: add first tests for clean.py"',
]

// ---- 1. First tests ----

const PARAM_TEST = `

@pytest.mark.parametrize(
    "value, unit, expected",
    [
        (32, "F", 0),
        (212, "F", 100),
        (-40, "F", -40),
        (21.5, "C", 21.5),
    ],
)
def test_to_celsius(value, unit, expected):
    assert to_celsius(value, unit) == pytest.approx(expected)


def test_unknown_unit_is_rejected():
    with pytest.raises(ValueError, match="Unknown unit"):
        to_celsius(300, "K")
`

const FORECAST_TESTS = `import pytest

from src.forecast import moving_average


@pytest.fixture
def last_week():
    """Temperatures from the last five days at ST01."""
    return [4.2, 5.0, 6.1, 7.3, 8.0]


def test_moving_average_uses_last_three_days(last_week):
    assert moving_average(last_week) == 7.1


def test_window_of_one_is_the_last_value(last_week):
    assert moving_average(last_week, window=1) == 8.0
`

const firstTests: Mission = {
  id: 'quality-1-first-tests',
  chapter: 'quality',
  title: 'First tests',
  machine: 'you',
  start: () => prepare(laptop(), 'you', projectWithTests(CLEAN_PY.buggyConversion)),
  goals: [
    goal('env', 'Create and activate an environment, and install the requirements', (s) => {
      const st = pythonState(s.world.machines.you)
      return st.active !== 'base' && 'pytest' in activeEnv(s.world.machines.you).packages && 'pandas' in activeEnv(s.world.machines.you).packages
    }),
    goal('red', 'Run the tests and read the failure', (s) => ran(s, /^\s*(python -m )?pytest\b/, { anyExit: true, output: /\d+ failed/ })),
    goal('green', 'Fix the code so that every test passes', (s) =>
      file(s, 'src/clean.py')?.includes('(value - 32) * 5 / 9') === true && ran(s, /^\s*(python -m )?pytest\b/, { output: /=+ (\d+ passed)(, \d+ (skipped|deselected|xfailed))* in / }),
    ),
    goal('parametrize', 'Test many inputs at once with @pytest.mark.parametrize', (s) =>
      testFiles(s).some((t) => /@pytest\.mark\.parametrize/.test(t)) && ran(s, /^\s*(python -m )?pytest\b/, { output: /\[[^\]]+\] PASSED|[1-9]\d* passed/ }),
    ),
    goal('fixture', 'Share test data through a @pytest.fixture', (s) =>
      testFiles(s).some((t) => {
        const m = /@pytest\.fixture\s*\n\s*def (\w+)\(/.exec(t)
        return !!m && new RegExp(`def test_\\w+\\([^)]*\\b${m[1]}\\b`).test(t)
      }),
    ),
    goal('coverage', 'Measure how much of src/ your tests cover', (s) => ran(s, /^\s*(python -m )?pytest\b.*--cov/, { anyExit: true, output: /TOTAL/ })),
    goal('commit', 'Commit the fix and the new tests', (s) => {
      const repo = projectRepo(s)
      if (!repo) return false
      const tree = headTree(repo)
      return tree['src/clean.py']?.includes('(value - 32) * 5 / 9') === true && Object.entries(tree).some(([p, t]) => p.startsWith('tests/') && /parametrize/.test(t)) && workingTreeClean(s)
    }),
  ],
  solution: [
    'python -m venv .venv',
    'source .venv/bin/activate',
    'pip install -r requirements.txt',
    'pytest',
    { edit: 'src/clean.py', content: (t) => t.replace('(value - 32) * 9 / 5', '(value - 32) * 5 / 9') },
    'pytest',
    { edit: 'tests/test_clean.py', content: (t) => t + PARAM_TEST },
    { edit: 'tests/test_forecast.py', content: FORECAST_TESTS },
    'pytest -v',
    'pytest -k unknown',
    'pytest --cov=src --cov-report=term-missing',
    'git add src tests',
    'git commit -m "fix: convert Fahrenheit correctly and test it"',
  ],
}

// ---- 2. Lint & format ----

function projectIsClean(s: MissionState): boolean {
  const m = s.world.machines.you
  const settings = ruffSettings({ ...m, cwd: PROJECT_ROOT })
  return Object.entries(m.files)
    .filter(([p]) => p.startsWith(`${PROJECT_ROOT}/`) && p.endsWith('.py') && !p.includes('/.venv/'))
    .every(([, text]) => {
      const r = lint(text, settings.lint)
      return !r.syntaxError && !r.diagnostics.length && format(text, settings.format) === text
    })
}

const lintFormat: Mission = {
  id: 'quality-2-lint-format',
  chapter: 'quality',
  title: 'Lint & format',
  machine: 'you',
  start: () =>
    prepare(laptop(), 'you', [
      ...projectWithTests(CLEAN_PY_MESSY),
      'python -m venv .venv',
      'source .venv/bin/activate',
      'pip install -r requirements.txt',
    ]),
  goals: [
    goal('autofix', 'Let ruff fix what is safe to fix', (s) => ran(s, /^\s*ruff check\b.*--fix/, { anyExit: true, output: /fixed/ })),
    goal('config', 'Configure the rule sets E, F, I and T20 in pyproject.toml', (s) => {
      const toml = file(s, 'pyproject.toml') ?? ''
      return /\[tool\.ruff(\.lint)?\]/.test(toml) && ['"E"', '"F"', '"I"', '"T20"'].every((r) => toml.includes(r))
    }),
    goal('print', 'Remove the debug print from clean.py', (s) => !/^\s*print\(/m.test(file(s, 'src/clean.py') ?? 'print(')),
    goal('noqa', "Keep forecast.py's print (it is the output!) with a targeted # noqa", (s) => /print\(.*#\s*noqa:\s*T201/.test(file(s, 'src/forecast.py') ?? '')),
    goal('clean', 'ruff check and ruff format --check both pass', (s) => projectIsClean(s) && ran(s, /^\s*ruff format\b/)),
    goal('commit', 'Commit the tidy code', (s) => {
      const repo = projectRepo(s)
      return !!repo && projectIsClean(s) && workingTreeClean(s) && headTree(repo)['pyproject.toml'] !== undefined
    }),
  ],
  solution: [
    'ruff check .',
    'ruff rule F841',
    'ruff check . --fix',
    { edit: 'src/clean.py', content: (t) => t.replace('    debug_rows = 0\n', '') },
    { edit: 'pyproject.toml', content: PYPROJECT },
    'ruff check .',
    'ruff check . --fix',
    { edit: 'src/clean.py', content: (t) => t.replace('    print("Cleaning readings...")\n', '') },
    { edit: 'src/forecast.py', content: (t) => t.replace('°C")\n', '°C")  # noqa: T201\n') },
    'ruff check .',
    'ruff format . --check',
    'ruff format . --diff',
    'ruff format .',
    'ruff format . --check',
    'pytest',
    'git add .',
    'git commit -m "style: lint and format the code with ruff"',
  ],
}

export const CHAPTER3: Mission[] = [firstTests, lintFormat]
