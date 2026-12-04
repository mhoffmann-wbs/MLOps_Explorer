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
}

export const SANDBOX_TEXT = {
  intro: [
    'The sandbox is yours: the weather-cleaner project with git configured, no repository yet. Try anything; nothing can break.',
    'The time machine below rewinds to any earlier step. Typing a command after rewinding continues from there.',
  ],
}
