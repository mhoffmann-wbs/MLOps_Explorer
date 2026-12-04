// The project's GitHub Actions workflows as the course builds them up (Chapters 4 and 6).

export const WORKFLOW_PATH = '.github/workflows/ci.yml'

const PATHS = `["src/**", "tests/**", "data/**", "requirements.txt", ".github/workflows/**"]`

const SETUP_STEPS = `      - name: Check out repository
        uses: actions/checkout@v4
      - name: Set up Python
        uses: actions/setup-python@v5
        with:
          python-version: "3.11"
      - name: Install dependencies
        run: |
          python -m pip install --upgrade pip
          pip install -r requirements.txt
`

/** Chapter 4, mission 1: one job that installs the requirements and runs the tests. */
export const CI_FIRST = `name: CI

on:
  push:
    branches: [ main ]
    paths: ${PATHS}

jobs:
  build:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
${SETUP_STEPS}      - name: Run tests
        run: pytest -v
`

/** CI_FIRST plus a lint step whose indentation is off by one space: GitHub can't read the file. */
export const CI_BAD_INDENT = CI_FIRST.replace(
  '        run: pytest -v\n',
  '        run: pytest -v\n      - name: Lint\n         run: ruff check .\n',
)

/** CI_FIRST plus the lint step, correctly indented. */
export const CI_WITH_LINT = CI_FIRST + `      - name: Lint\n        run: ruff check .\n`

/** Chapter 4, mission 3: tests and lint as parallel jobs, also on pull requests. */
export const CI_PARALLEL = `name: CI

on:
  push:
    branches: [ main ]
    paths: ${PATHS}
  pull_request:
    paths: ${PATHS}

jobs:
  lint-and-format:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
${SETUP_STEPS}      - name: Run linter and formatter checks
        run: |
          ruff check .
          ruff format . --check
  test:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
${SETUP_STEPS}      - name: Run tests with pytest
        run: pytest -v
`

/** Chapter 6: the full pipeline. Lint and tests in parallel gate `build-and-push`, which only runs on pushes. */
export const CI_PIPELINE = `${CI_PARALLEL}  build-and-push:
    runs-on: ubuntu-latest
    needs: [test, lint-and-format]
    if: github.event_name == 'push'
    steps:
      - name: Check out repository
        uses: actions/checkout@v4
      - name: Log in to Docker Hub
        uses: docker/login-action@v3
        with:
          username: \${{ secrets.DOCKERHUB_USERNAME }}
          password: \${{ secrets.DOCKERHUB_TOKEN }}
      - name: Build and push Docker image
        uses: docker/build-push-action@v5
        with:
          context: .
          push: true
          tags: \${{ secrets.DOCKERHUB_USERNAME }}/weather-cleaner:latest
`
