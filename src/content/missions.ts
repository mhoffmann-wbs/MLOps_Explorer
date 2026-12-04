// Story text, hints and success notes per mission. Goals and solutions live in src/sim/missions/.
// Text uses `backticks` for commands; the UI renders them as clickable code that types into the terminal.

export interface MissionText {
  /** Paragraphs. */
  intro: string[]
  /** Revealed one at a time. */
  hints: string[]
  success: string
}

export const MISSION_TEXT: Record<string, MissionText> = {
  'git-1-hello': {
    intro: [
      'The weather-station club has sent you their project: a folder called `weather-cleaner` with some data and a first Python script. Nobody has tracked its history yet. That changes today.',
      'Before git can record anything, it needs to know who you are: every commit is stamped with a name and an email. Then you turn the folder into a repository and take a look around.',
    ],
    hints: [
      'Check git is installed with `git --version`, then introduce yourself: `git config --global user.name "Your Name"` and `git config --global user.email "you@example.com"`.',
      '`git init` creates the repository: a hidden `.git` folder, the "brain" that stores every version. You only do this once per project.',
      'Hidden files start with a dot. `ls -a` shows them; `ls .git` and `cat .git/HEAD` let you peek inside.',
      '`git status` is the command you will type most often. Read what it says: which branch you are on, and which files git sees but does not track yet.',
    ],
    success: 'You have a repository! Git sees your files but is not tracking them yet. That is the next mission.',
  },
  'git-2-first-save-points': {
    intro: [
      'Time for your first commits: save points you can always return to. A good commit is one logical change, like a save point in a game after finishing a level.',
      'Careful: the folder contains a `.env` file with an API key. Secrets must never end up in git history, so tell git to ignore it before you add anything.',
      'Make separate commits for the project setup, the data and the code, with conventional messages like `chore:`, `data:` and `feat:`.',
    ],
    hints: [
      'Create a `.gitignore` containing `.env`: `echo ".env" > .gitignore`. Then `git status` no longer lists `.env`.',
      'Stage files with `git add <file>`, check what is staged with `git status` or `git diff --staged`, then save with `git commit -m "chore: add README, requirements and .gitignore"`.',
      'Stage a whole folder with `git add data/`, then commit it on its own: `git commit -m "data: add raw station readings"`.',
      'Finally `git add src/` and `git commit -m "feat: load and validate raw readings"`. `git log --oneline` shows your three save points.',
    ],
    success: 'Three clean, separate commits and no secrets in the history. That is a professional start.',
  },
  'git-3-history-detective': {
    intro: [
      'Station ST02 reports in Fahrenheit, and since recently its cleaned temperatures are wildly wrong. Somebody broke the conversion, and several unrelated commits have happened since.',
      'Use the history to find the commit that introduced the bug and see exactly what changed. Then fix it with a new commit on top: shared history is never rewritten.',
    ],
    hints: [
      '`git log --oneline` lists the commits. `git log --oneline -- src/clean.py` lists only the ones that touched the cleaning script.',
      '`git log -p -- src/clean.py` shows the actual changes (the patch) of each of those commits. Look for the conversion formula.',
      'The pickaxe finds when a piece of text appeared or disappeared: `git log -S"9 / 5" --oneline`. Then `git show <hash>` shows that commit in full.',
      'The correct formula is `(value - 32) * 5 / 9`. Fix it in the editor, check with `git diff`, then `git commit -am "fix: convert Fahrenheit with 5/9 instead of 9/5"`.',
    ],
    success: 'Bug found and fixed, with the history intact. `log -p` and `log -S` are your detective tools from now on.',
  },
  'git-4-branch-out': {
    intro: [
      'Branches let you work on something new without disturbing `main`. You will try the three things that can happen when you merge a branch back.',
      '1) A fast-forward: main has not moved, so git simply slides it forward. 2) A merge commit: both sides moved, so git ties them together. 3) A conflict: both sides changed the same line, and you decide what the result should be.',
    ],
    hints: [
      'Create and switch in one go: `git switch -c feature/forecast`. Add a file (e.g. `src/forecast.py` in the editor), commit it, `git switch main`, then `git merge feature/forecast`: a fast-forward.',
      'For a merge commit, commit on a new branch *and* on main before merging. Watch the graph split and join. `git log --oneline --graph` shows the same thing in text.',
      'For a conflict, change the same line on a branch and on main (e.g. the docstring of `to_celsius` in `src/clean.py`), then merge. Git stops and marks the conflict in the file.',
      'Resolve it in the editor (or with the Keep buttons), then `git add src/clean.py` and `git commit` to finish the merge. Clean up merged branches with `git branch -d <name>`.',
    ],
    success: 'Fast-forward, merge commit and conflict: you have seen every way a merge can go.',
  },
  'git-5-undo': {
    intro: [
      'Everybody makes mistakes. Git has a tool for each kind of undo, and choosing the right one depends on where the change lives: working directory, staging area or repository.',
      'The golden rule: commits that exist only on your machine may be rewritten with `reset`. Commits already shared with others are undone with `revert`, which adds a new commit instead of erasing history.',
    ],
    hints: [
      'Edit a file, then throw the edit away: `git restore README.md`. (This cannot be undone: uncommitted work is gone.)',
      'Stage two files, then take one back out of the staging area without losing the edit: `git restore --staged src/clean.py`.',
      'Commit with a typo in the message, then fix it: `git commit --amend -m "a better message"`. Make another commit and undo it safely with `git revert HEAD`.',
      'Park unfinished work with `git stash`, make an urgent commit, then try `git reset --hard HEAD~1`. Panic? `git reflog` remembers where HEAD was: `git reset --hard HEAD@{1}` brings the commit back. Finally `git stash pop`.',
    ],
    success: 'restore, restore --staged, amend, revert, reset, stash and reflog: you can now undo almost anything.',
  },
  'git-6-rewriting-history': {
    intro: [
      'A stretch mission. `main` has moved on since you started `feature/forecast`, and the `experiments` branch contains one urgent fix you want, plus experiments you do not.',
      'Rebase the feature branch onto the latest main for a straight history, cherry-pick just the fix, tag the release, and take a trip to an old commit in "detached HEAD" state.',
    ],
    hints: [
      'Look at the graph first: `git log --oneline --graph --all`. Then `git switch feature/forecast` and `git rebase main` replays its commits on top of main.',
      'Back on main, `git merge feature/forecast` is now a fast-forward. `git cherry-pick experiments~1` copies just the fix (the commit before the tip of experiments).',
      'An annotated tag carries a message: `git tag -a v1.0 -m "First release"`.',
      '`git checkout v1.0~3` visits an older commit without a branch ("detached HEAD"). Look around, then go back with `git switch main`.',
    ],
    success: 'Rebase, cherry-pick, tags and detached HEAD: the tools for a tidy, readable history.',
  },
  'github-1-keys': {
    intro: [
      'Your project deserves a home on GitHub, so that it is backed up and others can work on it. First, GitHub needs a way to know it is really you when your laptop connects.',
      'You will create an SSH key pair: a private key that never leaves your laptop, and a public key that you give to GitHub. When you connect, your laptop proves it holds the private key, with no password involved.',
    ],
    hints: [
      'Check whether you already have keys: `ls ~/.ssh` (an error here just means: not yet).',
      'Create a pair with `ssh-keygen -t ed25519 -C "ada@example.com"`. It writes two files: `id_ed25519` (private, keep it secret) and `id_ed25519.pub` (public).',
      'Show the public key with `cat ~/.ssh/id_ed25519.pub`, then in the GitHub view open **Settings → SSH keys**, paste it and save. Paste the .pub content, never the private key!',
      'Test the connection with `ssh -T git@github.com`. "Hi ada! You\'ve successfully authenticated" means it worked. (ssh still exits with code 1, because GitHub does not offer a shell.)',
    ],
    success: 'GitHub now recognises your laptop. From here on, push and pull work without passwords.',
  },
  'github-2-publish-clone': {
    intro: [
      'There are two ways a project and GitHub meet. Workflow A: you already have a local project and publish it. Workflow B: the project is on GitHub and you clone it.',
      'Publish your weather-cleaner to a new GitHub repository. Then put it where it is actually needed: the club\'s weather-station Raspberry Pi, which clones it. Use the machine tabs above the terminal to switch to the Pi.',
    ],
    hints: [
      'In the GitHub view, choose **New repository**, name it `weather-cleaner` and leave it empty: no README, so its history does not clash with yours.',
      'Connect your local repository: `git remote add origin git@github.com:ada/weather-cleaner.git`, check with `git remote -v`.',
      'Push and set the upstream at the same time: `git push -u origin main`. Afterwards `git status` tells you whether you are ahead of or behind `origin/main`.',
      'Switch to the Pi tab. It has no SSH key, but reading a public repository works over HTTPS: `git clone https://github.com/ada/weather-cleaner.git`, then `cd weather-cleaner` and `ls`.',
    ],
    success: 'Published and cloned. For your next new project, try creating it on GitHub first and cloning it: the easiest start of all.',
  },
  'github-3-team-rhythm': {
    intro: [
      'Robin from the club now works on the project too. The rhythm of teamwork is: pull before you start, push when a piece of work is done.',
      'Add a "Forecast" section at the end of the README and commit it. Meanwhile Robin is busy too… When git refuses your push, follow its advice: pull, decide how to combine your work, resolve the conflict, and push.',
    ],
    hints: [
      'Edit `README.md` in the editor (add a `## Forecast` section at the end), then `git commit -am "docs: explain the forecast"` and `git push`.',
      'The push is rejected: GitHub has a commit (Robin\'s) that you do not have. `git pull` fetches it, but stops: your branches have diverged and git wants you to choose how to combine them.',
      'For teams, merging is the safe default: `git config --global pull.rebase false`. Then `git pull` again. Both of you added a section at the end of the README, so there is a conflict.',
      'Keep both sections (the "Keep both" button helps), then `git add README.md`, `git commit` and `git push`. Robin can now pull your merge.',
    ],
    success: 'Rejected push → pull → resolve → push: the everyday rhythm of working on a team. Conflicts are normal, not errors.',
  },
  'github-4-contributor': {
    intro: [
      'Kai maintains the original weather-cleaner, and you would like to improve it. You cannot push to Kai\'s repository, but you can fork it: your own copy on GitHub, where you can push freely.',
      'Propose two improvements, each on its own branch and in its own pull request. Kai will review them. Respond to the review, then bring Kai\'s updated main back into your local copy.',
    ],
    hints: [
      'In the GitHub view, open `kai/weather-cleaner` and press **Fork**. Then clone *your* fork: `git clone git@github.com:ada/weather-cleaner.git` and `cd weather-cleaner`.',
      'One change per branch: `git switch -c docs/usage`, edit, commit, `git push -u origin docs/usage`. GitHub then offers **Compare & pull request**: open it against Kai\'s main.',
      'Go back with `git switch main` and start the second branch, e.g. `git switch -c feature/station-summary` with a small new function. Push it and open a second pull request.',
      'Kai asks for a change on the second PR. Commit the fix on the *same* branch and `git push`: the PR updates itself. Finally: `git remote add upstream git@github.com:kai/weather-cleaner.git` and `git pull upstream main`.',
    ],
    success: 'Fork → branch → change → push → pull request → review → merge → sync: the open-source workflow, start to finish.',
  },
  'github-5-maintainer': {
    intro: [
      'Now you are the maintainer. Noor has forked your repository and sent three pull requests. Your job: review them carefully and handle each one professionally.',
      'Merge what is good, request changes (with a comment on the exact line) where something should improve, and close what is not needed, always with a friendly explanation. Then update your local copy.',
    ],
    hints: [
      'Open **Pull requests** in the GitHub view. Look at each PR\'s **Files changed** tab before deciding.',
      'PR #2 leaves a debug `print` in the code and has no docstring. Click a line\'s **+** to comment on it, then **Review changes → Request changes**.',
      'PR #1 is good: approve it and merge it. PR #3 adds the same thing as #1: close it with a comment that explains why.',
      'Noor fixes #2 after your review. Check the new commit, approve and merge it. Then `git pull` locally: your laptop does not know about merges on GitHub until you pull.',
    ],
    success: 'Merged, requested changes, closed with care, and synced. That is what good maintainers do.',
  },
  'quality-1-first-tests': {
    intro: [
      'Robin "tidied up" `to_celsius` last night and pushed it straight to main. Did it still work? Nobody knows, because nothing checks it automatically. Tests change that.',
      'The project already has a first test file, `tests/test_clean.py`. Set up a Python environment, run the tests, fix what they find, then write better tests: many inputs at once, shared test data, and a look at how much of the code your tests actually run.',
    ],
    hints: [
      'Keep each project\'s packages separate: `python -m venv .venv`, then `source .venv/bin/activate` (your prompt shows `(.venv)`), then `pip install -r requirements.txt`. (conda works too: `conda create -n weather python=3.11 -y` and `conda activate weather`.)',
      'Run `pytest`. The `F` and the FAILURES section show the expected and the actual value, plus where the wrong value came from. Fix `src/clean.py` in the editor and run `pytest` again.',
      'One test, many inputs: decorate a test with `@pytest.mark.parametrize("value, unit, expected", [(32, "F", 0), (212, "F", 100)])` and give the function those three parameters. `pytest -v` lists every case.',
      'A fixture is a function decorated with `@pytest.fixture` that returns test data; a test receives it by using its name as a parameter. Then `pytest --cov=src --cov-report=term-missing`, and finally `git add src tests` and commit.',
    ],
    success: 'Red, green, and better tests: from now on, a broken conversion can\'t sneak back in unnoticed.',
  },
  'quality-2-lint-format': {
    intro: [
      'Before Kai merges anything, the code has to look professional: no unused imports, no forgotten debug output, one consistent style. Checking that by eye is tedious; ruff does it in milliseconds.',
      'ruff is two tools in one. The linter (`ruff check`) finds problems; the formatter (`ruff format`) rewrites the layout. Your environment is ready and ruff is installed.',
    ],
    hints: [
      'Run `ruff check .`. Learn what a rule means with `ruff rule F841`. `ruff check . --fix` applies the fixes that are safe; the unused variable is your call: delete it in the editor.',
      'Create `pyproject.toml` with a `[tool.ruff.lint]` section and `select = ["E", "F", "I", "T20"]`. Now `ruff check .` also finds `print` calls (T201) and unsorted imports (I001, fixable with `--fix`).',
      'The print in `clean.py` is leftover debugging: delete it. The one in `forecast.py` is the program\'s actual output: keep it and silence just that rule on that line with `# noqa: T201`.',
      'Formatting: `ruff format . --check` tells you which files would change, `ruff format . --diff` shows how, `ruff format .` applies it. Run `pytest` to be sure nothing broke, then commit.',
    ],
    success: 'Clean, consistent and checked. Bonus: a pre-commit hook (`.pre-commit-config.yaml` with ruff, then `pre-commit install`) runs these checks before every commit.',
  },
  'actions-1-first-workflow': {
    intro: [
      'Your tests pass on your laptop. But will Robin remember to run them before pushing? Will you, on a Friday afternoon? GitHub Actions can run them for you on every push, on a fresh machine, every single time.',
      'A workflow is a YAML file in `.github/workflows/`. It says *when* to run (`on:`), *where* (`runs-on:`, a fresh virtual machine) and *what* (`steps:`). Write one, push it, and watch the run in the Actions tab.',
    ],
    hints: [
      'Create `.github/workflows/ci.yml` in the editor. The exact folder matters: GitHub looks nowhere else. Start with `name: CI` and an `on:` section: `push:` with `branches: [ main ]`.',
      'Add a job: `jobs:` → `build:` → `runs-on: ubuntu-latest` and `steps:`. The first step is always `uses: actions/checkout@v4` (it copies your repository onto the runner), then `uses: actions/setup-python@v5` with `python-version: "3.11"`.',
      'Then `run:` steps: `pip install -r requirements.txt` and `pytest -v`. YAML is picky about indentation: two spaces per level, and list items start with `- `.',
      'Commit and `git push`, then open 🌐 GitHub → Actions. Finally add a `paths:` filter (`"src/**"`, `"tests/**"`, `"requirements.txt"`, `".github/workflows/**"`), change only the README, push, and see that nothing runs.',
    ],
    success: 'GitHub now tests every push for you, and skips pushes that only touch documentation. That is continuous integration.',
  },
  'actions-2-red-to-green': {
    intro: [
      'You have three commits waiting on your laptop. They were made in a hurry, and each one hides a problem. Push them and let CI find out what is wrong.',
      'A red ❌ is not a disaster: it is CI doing its job. Open the failed run, find the step that failed, read its log from the bottom up, fix the cause locally, push again. Repeat until green.',
    ],
    hints: [
      '`git push`, then open the run in the Actions tab. "Invalid workflow file" means no job ran at all: the YAML itself is broken. The message names the line.',
      'Look at that line in `.github/workflows/ci.yml`: one key is indented one space too far. Fix it, `git commit -am "ci: …"`, `git push`.',
      'Now the "Install dependencies" step fails: pip cannot find a package. Compare `requirements.txt` with what you need. (Running `pip install -r requirements.txt` locally shows the same error.)',
      'Next the tests fail. The log shows which assertion. `git log --oneline` and `git show` reveal the commit that broke the conversion; fix `src/clean.py`, run `pytest` locally, then push.',
    ],
    success: 'Red, red, red, green. Every failure pointed at exactly one step and one cause. Reading logs is the core CI skill.',
  },
  'actions-3-pr-checks': {
    intro: [
      'Checking `main` after a push is good. Checking a change *before* it reaches `main` is better. With a `pull_request` trigger, every pull request gets its checks, and branch protection can refuse to merge until they pass.',
      'You will also split the workflow into two jobs, tests and lint, which run in parallel on separate machines: faster feedback, and you see at a glance which kind of problem you have.',
    ],
    hints: [
      'Work on a branch: `git switch -c feature/parallel-checks`. In `ci.yml`, add `pull_request:` under `on:` and split the job into `test` and `lint-and-format`. Jobs without `needs:` run in parallel.',
      'The lint job runs `ruff check .` and `ruff format . --check`. While you are at it, your quick debug `print(df.head())` in `clean.py` comes along. Commit, push with `-u`, and open a pull request on GitHub.',
      'In Settings → Branches, protect `main`: require a pull request and require status checks to pass. Now try to merge: the failing lint check blocks it.',
      'Remove the print, commit, `git push`. The pull request gets a new run; when both checks are green, merge. Then `git switch main` and `git pull`.',
    ],
    success: 'No change reaches main without passing tests and lint. You built the gate the whole CI/CD pipeline will rely on.',
  },
  'docker-1-first-image': {
    intro: [
      '"It works on my machine" is not good enough: the club wants to run the cleaner on a server with a different Python and no pandas installed. Docker solves this by packaging everything (the OS, Python, the dependencies and your code) into one **image**. A running instance of an image is a **container**.',
      'The recipe for an image is a `Dockerfile`: one instruction per line, and each instruction becomes a **layer**. Write it, build the image, and run it.',
    ],
    hints: [
      'Create `Dockerfile` (no extension) in the project folder. Start from an official Python image: `FROM python:3.11-slim`, then `WORKDIR /app`.',
      'Copy the requirements and install them: `COPY requirements.txt .` and `RUN pip install --no-cache-dir -r requirements.txt`. Then `COPY src/ src/` and `COPY data/ data/`, and the default command: `CMD ["python", "src/clean.py"]`.',
      '`docker build -t weather-cleaner .` (the dot is the build context: the folder Docker may copy files from). "Cannot connect to the Docker daemon"? Docker Desktop is not running: start it with `open -a Docker`.',
      '`docker images` lists your image. `docker run weather-cleaner` starts a container that runs the CMD. `docker ps -a` shows it afterwards, exited with code 0.',
    ],
    success: 'You built and ran your first image. Anyone with Docker can now run the cleaner exactly like you do.',
  },
  'docker-2-layer-cache': {
    intro: [
      'Docker caches every layer. When you rebuild, it reuses layers until it reaches the first instruction whose input changed, and rebuilds everything from there on.',
      'That makes the order of your Dockerfile matter a lot: installing pandas takes much longer than copying a few Python files. Watch the layer stack in the 🐳 Docker view while you experiment.',
    ],
    hints: [
      'Rebuild without changing anything: `docker build -t weather-cleaner .`. Every step says CACHED and the build takes no time.',
      'Change some code in `src/clean.py` (a comment is enough) and rebuild: only `COPY src/ src/` and the layers after it are rebuilt. The slow `pip install` stays cached.',
      'Now add a package to `requirements.txt` (e.g. `requests`) and rebuild: the install layer has to run again. That is expected: the dependencies really changed.',
      'Finally try the "lazy" order: replace the two COPY lines with a single `COPY . .` *before* the `RUN pip install`. Change code and rebuild twice: every code change now reinstalls everything. Put the good order back.',
    ],
    success: 'Rarely changing things first, often changing things last: that rule keeps builds fast.',
  },
  'docker-3-data-in-out': {
    intro: [
      'Containers are disposable: anything a container writes lives only inside it. When the cleaner writes `data/clean_readings.csv` inside the container, your laptop never sees the file.',
      'A **volume** (here a bind mount) connects a folder on your laptop with a folder in the container. You will also override the default command, clean up after yourself, and look around inside a container with an interactive shell.',
    ],
    hints: [
      'Run `docker run weather-cleaner`, then `ls data` on your laptop: no `clean_readings.csv`. It was written inside the container.',
      'Mount your data folder: `docker run -v "$(pwd)/data:/app/data" weather-cleaner`. Now `ls data` shows the output. To run something else, append a command: `docker run -v "$(pwd)/data:/app/data" weather-cleaner python src/forecast.py --station ST01`.',
      '`docker ps -a` lists every container you created. Remove them with `docker rm <id or name>`, or let Docker do it: `docker run --rm …`. `docker rmi` refuses to delete an image that a container still uses.',
      'Look inside: `docker run -it --rm weather-cleaner /bin/sh`. Try `pwd`, `ls`, `ls src`, then `exit`. Finally tidy up with `docker system prune`.',
    ],
    success: 'Volumes for data in and out, command overrides, cleaning up and a look inside: you can use containers in daily work now.',
  },
  'docker-4-slim-composed': {
    intro: [
      'Two things to improve before the image goes public. First, `COPY . .` sends everything to Docker, including the `.env` file with the API key and the local `.venv`. A `.dockerignore` file keeps them out.',
      'Second, size: big images are slow to push and pull. A multi-stage build installs dependencies in one stage and copies only the result into a slim final image. And with `docker compose` you describe how to run it in a file instead of a long command line.',
    ],
    hints: [
      'Create `.dockerignore` with lines like `.env`, `.venv/`, `.git/`, `__pycache__/`, `.pytest_cache/`. Rebuild and compare the "transferring context" size. Check with `docker run --rm weather-cleaner ls -a` that `.env` is not in the image.',
      'Multi-stage: `FROM python:3.11 AS builder` installs the requirements into a folder (`pip install --prefix=/install -r requirements.txt`); the final stage starts `FROM python:3.11-slim` and copies them with `COPY --from=builder /install /usr/local`. Build it as `weather-cleaner:slim` and compare sizes with `docker images`.',
      'Create `docker-compose.yml` with a service `cleaner` that has `build: .` and `volumes: ["./data:/app/data"]`. `docker compose up` builds and runs it; `docker compose ps` and `docker compose down` manage it.',
    ],
    success: 'Smaller, safer and documented in a file: the image is ready to be published.',
  },
  'cicd-1-secrets': {
    intro: [
      'The pipeline will push your image to the registry, so GitHub Actions needs to log in there. Never write a password into a workflow file: everyone who can read the repository could read it, forever, in the git history.',
      'Instead, create an **access token** on the registry (it can be revoked at any time and has limited rights) and store it as an encrypted **secret** on GitHub. Workflows read it as `${{ secrets.NAME }}`, and logs show it as `***`.',
    ],
    hints: [
      'Open 📦 Registry → account settings → Personal access tokens → create one called `github-actions-token` with Read & Write scope. Copy the value right away: it is shown only once.',
      'On 🌐 GitHub: your repository → Settings → Secrets and variables → Actions. Add `DOCKERHUB_USERNAME` (your registry username) and `DOCKERHUB_TOKEN` (the token).',
      'Try the login locally first: `docker login -u ada -p <token>`, then tag and push by hand: `docker tag weather-cleaner ada/weather-cleaner:0.1` and `docker push ada/weather-cleaner:0.1`.',
    ],
    success: 'The token lives in exactly two places: the registry (where it can be revoked) and GitHub\'s encrypted secrets. Nowhere in your code.',
  },
  'cicd-2-full-pipeline': {
    intro: [
      'Everything comes together: on every push to `main`, lint and tests run in parallel; only if both pass does a third job build the Docker image and push it to the registry. Broken or badly formatted code can never become a published image.',
      'The `needs:` key is the gate. You will add the `build-and-push` job on a branch, go through a pull request with checks, merge, and watch `main` publish `weather-cleaner:latest`.',
    ],
    hints: [
      'On a branch (`git switch -c ci/build-and-push`), add a job `build-and-push` with `needs: [test, lint-and-format]` to `ci.yml`. Its steps: `actions/checkout@v4`, `docker/login-action@v3` with `username`/`password` from the two secrets, and `docker/build-push-action@v5` with `context: .`, `push: true` and `tags: ${{ secrets.DOCKERHUB_USERNAME }}/weather-cleaner:latest`.',
      'Should a pull request push images? Usually not: add `if: github.event_name == \'push\'` to the job so it only publishes from main. In the PR the job shows as skipped.',
      'Push the branch, open a pull request, wait for the checks, merge. The merge is a push to `main`: the run shows three jobs, the third starting only after the other two.',
      'Open 📦 Registry: `ada/weather-cleaner` has a fresh `latest` tag. Anyone can now `docker pull ada/weather-cleaner` and run the cleaner.',
    ],
    success: 'Commit → checks → gate → image → registry, all automatic. That is a complete CI/CD pipeline.',
  },
}

export const SANDBOX_TEXT = {
  intro: [
    'The sandbox is yours: the weather-cleaner project with git configured, no repository yet. Try anything; nothing can break.',
    'The time machine below rewinds to any earlier step. Typing a command after rewinding continues from there.',
  ],
}
