// The project's Docker files as the course builds them (Chapter 5): the Dockerfile, `.dockerignore`, a multi-stage
// variant and a compose file. Variants (`DOCKERFILE_COPY_FIRST`, …) are what the layer-cache lessons switch between.

const CMD = `CMD ["python", "src/clean.py", "--input", "data/raw_readings.csv", "--output", "data/clean_readings.csv"]`

/** The course Dockerfile: dependencies first, code last, so a code change keeps the slow pip layer cached. */
export const DOCKERFILE = `FROM python:3.11-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY src/ src/
COPY data/ data/
${CMD}
`

/** The cache trap: copying everything before installing means every code change reinstalls the dependencies. */
export const DOCKERFILE_COPY_FIRST = `FROM python:3.11-slim
WORKDIR /app
COPY . .
RUN pip install --no-cache-dir -r requirements.txt
${CMD}
`

/** One stage on the full Python image: works, but ships a 1 GB base. */
export const DOCKERFILE_FAT = `FROM python:3.11
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY src/ src/
COPY data/ data/
${CMD}
`

/** Install on the full image, ship on the slim one: only /install is copied across. */
export const DOCKERFILE_MULTISTAGE = `# Stage 1: install the dependencies with the full Python image
FROM python:3.11 AS builder
WORKDIR /install
COPY requirements.txt .
RUN pip install --no-cache-dir --prefix=/install -r requirements.txt

# Stage 2: the small image we actually ship
FROM python:3.11-slim
WORKDIR /app
COPY --from=builder /install /usr/local
COPY src/ src/
COPY data/ data/
${CMD}
`

/** Keeps secrets, caches and the history out of the build context (and out of the image). */
export const DOCKERIGNORE = `.git
.env
.venv
__pycache__/
*.pyc
.pytest_cache/
outputs/
tests/
README.md
Dockerfile
.dockerignore
`

/** Two services from one build: the cleaner writes the CSV, the forecast reads it from the shared folder. */
export const DOCKER_COMPOSE = `services:
  cleaner:
    build: .
    volumes:
      - ./data:/app/data
  forecast:
    build: .
    command: python src/forecast.py --station ST01
    depends_on:
      - cleaner
    volumes:
      - ./data:/app/data
`
