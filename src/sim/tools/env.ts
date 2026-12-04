// Python environments: system/base Python, conda environments, venvs, and pip/conda installs from a small
// fake package index. Tools like pytest and ruff exist only once installed in the active environment.
import type { Draft } from 'immer'
import { Fail, print, type Ctx } from '../context'
import { abs, isDir, isFile, mkdirp, writeFile } from '../shell/fs'
import type { Machine, PyEnv, PythonState } from '../types'
import { basename } from '../util/path'

export const PYTHON_VERSION = '3.11.9'

interface PackageInfo {
  version: string
  deps?: string[]
  /** Download size shown by pip, e.g. "12.7 MB". */
  size: string
}

/** The fake PyPI / conda channel. Names are normalised (lower case, `-`). */
export const INDEX: Record<string, PackageInfo> = {
  pandas: { version: '2.2.3', deps: ['numpy', 'python-dateutil', 'pytz', 'tzdata'], size: '12.7 MB' },
  numpy: { version: '2.1.3', size: '16.3 MB' },
  'python-dateutil': { version: '2.9.0.post0', deps: ['six'], size: '229 kB' },
  six: { version: '1.17.0', size: '11 kB' },
  pytz: { version: '2024.2', size: '508 kB' },
  tzdata: { version: '2024.2', size: '346 kB' },
  pytest: { version: '8.3.4', deps: ['iniconfig', 'packaging', 'pluggy'], size: '343 kB' },
  iniconfig: { version: '2.0.0', size: '5.9 kB' },
  packaging: { version: '24.2', size: '65 kB' },
  pluggy: { version: '1.5.0', size: '20 kB' },
  'pytest-cov': { version: '6.0.0', deps: ['pytest', 'coverage'], size: '22 kB' },
  coverage: { version: '7.6.9', size: '235 kB' },
  ruff: { version: '0.8.4', size: '11.0 MB' },
  'pre-commit': { version: '4.0.1', deps: ['pyyaml'], size: '218 kB' },
  pyyaml: { version: '6.0.2', size: '751 kB' },
  matplotlib: { version: '3.9.3', deps: ['numpy'], size: '8.3 MB' },
  'scikit-learn': { version: '1.5.2', deps: ['numpy', 'scipy', 'joblib', 'threadpoolctl'], size: '13.3 MB' },
  scipy: { version: '1.14.1', deps: ['numpy'], size: '41.2 MB' },
  joblib: { version: '1.4.2', size: '301 kB' },
  threadpoolctl: { version: '3.5.0', size: '18 kB' },
  requests: { version: '2.32.3', size: '64 kB' },
  'python-dotenv': { version: '1.0.1', size: '19 kB' },
  pip: { version: '24.3.1', size: '1.8 MB' },
}

export const normalisePkg = (name: string) => name.toLowerCase().replace(/[_.]/g, '-')

export function pythonState(m: Machine | Draft<Machine>): PythonState {
  return m.python ?? { envs: { base: { kind: 'base', packages: {} } }, active: 'base' }
}

export function activeEnv(m: Machine | Draft<Machine>): PyEnv {
  const st = pythonState(m)
  return st.envs[st.active] ?? st.envs.base
}

export const isInstalled = (m: Machine | Draft<Machine>, pkg: string) => normalisePkg(pkg) in activeEnv(m).packages

/** The prompt prefix for the active environment, e.g. `(.venv) `. */
export function envPrefix(m: Machine): string {
  const st = pythonState(m)
  if (st.active === 'base') return ''
  return `(${st.envs[st.active]?.kind === 'venv' ? basename(st.active) : st.active}) `
}

function mutableState(m: Draft<Machine>): PythonState {
  m.python ??= { envs: { base: { kind: 'base', packages: {} } }, active: 'base' }
  return m.python
}

/** Where an env's packages live, for pip's "Requirement already satisfied: x in …" lines. */
function sitePackages(m: Machine | Draft<Machine>): string {
  if (m.isContainer) return '/usr/local/lib/python3.11/site-packages'
  const st = pythonState(m)
  const env = st.envs[st.active]
  if (env?.kind === 'venv') return `${env.path}/lib/python3.11/site-packages`
  if (env?.kind === 'conda') return `${m.home}/miniconda3/envs/${st.active}/lib/python3.11/site-packages`
  return `${m.home}/miniconda3/lib/python3.11/site-packages`
}

// ---- installing ----

interface Requirement {
  name: string
  spec: string
  source: string
}

/** Parses requirement lines like `pandas>=2.0`, ignoring comments and options. */
export function parseRequirements(text: string, file: string): Requirement[] {
  const out: Requirement[] = []
  text.split('\n').forEach((raw, i) => {
    const line = raw.replace(/#.*/, '').trim()
    if (!line || line.startsWith('-')) return
    const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)(\[[^\]]*\])?\s*(.*)$/.exec(line)
    if (m) out.push({ name: m[1], spec: m[3], source: `-r ${file} (line ${i + 1})` })
  })
  return out
}

/** Inside a container, an install leaves files behind: `<name>/` and `<name>-<version>.dist-info/METADATA`. Layers and COPY --from carry packages by those files. */
function writePackageFiles(m: Draft<Machine>, site: string, name: string, version: string) {
  const dir = name.replace(/-/g, '_')
  writeFile(m, `${site}/${dir}/__init__.py`, '')
  writeFile(m, `${site}/${dir}-${version}.dist-info/METADATA`, `Metadata-Version: 2.1\nName: ${name}\nVersion: ${version}\n`)
}

const ROOT_WARNING =
  "WARNING: Running pip as the 'root' user can result in broken permissions and conflicting behaviour with the system package manager, possibly rendering your system unusable. It is recommended to use a virtual environment instead: https://pip.pypa.io/warnings/venv. Use the --root-user-action option if you know what you are doing and want to suppress this warning."

interface InstallOptions {
  /** Where a container's package files go (`--user`, `--prefix`); defaults to the system site-packages. */
  site?: string
  quietRoot?: boolean
}

function install(ctx: Ctx, reqs: Requirement[], tool: 'pip' | 'conda', options: InstallOptions = {}) {
  const m = ctx.machine
  const st = mutableState(m)
  const env = st.envs[st.active]
  // Resolve everything first: one unknown package means nothing is installed (like pip).
  const missing = reqs.filter((r) => !(normalisePkg(r.name) in INDEX))
  if (missing.length) {
    const r = missing[0]
    if (tool === 'conda') {
      throw new Fail(
        `Channels:\n - defaults\nPlatform: linux-64\nCollecting package metadata (repodata.json): done\nSolving environment: failed\n\nPackagesNotFoundError: The following packages are not available from current channels:\n\n  - ${r.name}\n`,
        1,
      )
    }
    for (const x of reqs.slice(0, reqs.indexOf(r))) print(ctx, `Collecting ${x.name}${x.spec}${x.source ? ` (from ${x.source})` : ''}`)
    throw new Fail(
      `ERROR: Could not find a version that satisfies the requirement ${r.name}${r.spec}${r.source ? ` (from ${r.source})` : ''} (from versions: none)\nERROR: No matching distribution found for ${r.name}${r.spec}`,
      1,
    )
  }
  const todo: string[] = []
  const visit = (name: string) => {
    const n = normalisePkg(name)
    if (todo.includes(n)) return
    for (const d of INDEX[n].deps ?? []) visit(d)
    todo.push(n)
  }
  for (const r of reqs) visit(r.name)
  const fresh = todo.filter((n) => !(n in env.packages))

  if (tool === 'conda') {
    if (!fresh.length) {
      print(ctx, 'Channels:\n - defaults\nPlatform: linux-64\nCollecting package metadata (repodata.json): done\nSolving environment: done\n\n# All requested packages already installed.\n')
      return
    }
    print(ctx, 'Channels:\n - defaults\nPlatform: linux-64\nCollecting package metadata (repodata.json): done\nSolving environment: done\n')
    print(ctx, '## Package Plan ##\n')
    print(ctx, `  environment location: ${st.active === 'base' ? `${m.home}/miniconda3` : `${m.home}/miniconda3/envs/${st.active}`}\n`)
    print(ctx, 'The following NEW packages will be INSTALLED:\n')
    for (const n of fresh) print(ctx, `  ${n.padEnd(18)} pkgs/main/linux-64::${n}-${INDEX[n].version}`)
    print(ctx, '\nProceed ([y]/n)? y\n\nDownloading and Extracting Packages: done\nPreparing transaction: done\nVerifying transaction: done\nExecuting transaction: done')
  } else {
    for (const r of reqs) {
      const n = normalisePkg(r.name)
      if (n in env.packages) print(ctx, `Requirement already satisfied: ${r.name}${r.spec} in ${sitePackages(m)} (${env.packages[n]})`)
      else {
        print(ctx, `Collecting ${r.name}${r.spec}${r.source ? ` (from ${r.source})` : ''}`)
        print(ctx, `  Downloading ${n.replace(/-/g, '_')}-${INDEX[n].version}-py3-none-any.whl (${INDEX[n].size})`, 'muted')
      }
    }
    // Dependencies are discovered breadth-first, like pip's resolver reports them.
    const queue = reqs.map((r) => normalisePkg(r.name))
    const announced = new Set(queue)
    while (queue.length) {
      const parent = queue.shift()!
      for (const dep of INDEX[parent].deps ?? []) {
        if (announced.has(dep)) continue
        announced.add(dep)
        queue.push(dep)
        if (!fresh.includes(dep)) continue
        print(ctx, `Collecting ${dep} (from ${parent})`)
        print(ctx, `  Downloading ${dep.replace(/-/g, '_')}-${INDEX[dep].version}-py3-none-any.whl (${INDEX[dep].size})`, 'muted')
      }
    }
    if (fresh.length) {
      print(ctx, `Installing collected packages: ${fresh.join(', ')}`)
      print(ctx, `Successfully installed ${fresh.map((n) => `${n}-${INDEX[n].version}`).join(' ')}`, 'ok')
    }
    if (m.isContainer && !options.quietRoot) print(ctx, ROOT_WARNING, 'hint')
  }
  for (const n of fresh) {
    env.packages[n] = INDEX[n].version
    if (m.isContainer) writePackageFiles(m, options.site ?? sitePackages(m), n, INDEX[n].version)
  }
}

export function pip(ctx: Ctx, args: string[]) {
  const [sub, ...rest] = args
  const m = ctx.machine
  const env = activeEnv(m)
  switch (sub) {
    case 'install': {
      const reqs: Requirement[] = []
      const options: InstallOptions = {}
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i]
        if (a === '--user') options.site = `${m.home}/.local/lib/python3.11/site-packages`
        else if (a.startsWith('--prefix')) {
          const dir = a.includes('=') ? a.slice(a.indexOf('=') + 1) : rest[++i]
          if (dir) options.site = `${abs(m, dir)}/lib/python3.11/site-packages`
        } else if (a.startsWith('--root-user-action')) options.quietRoot = true
        else if (a === '-r' || a === '--requirement') {
          const file = rest[++i]
          if (!file) throw new Fail('ERROR: -r option requires 1 argument', 2)
          const path = abs(m, file)
          if (!isFile(m, path)) throw new Fail(`ERROR: Could not open requirements file: [Errno 2] No such file or directory: '${file}'`, 1)
          reqs.push(...parseRequirements(m.files[path], file))
        } else if (a === '--upgrade' || a === '-U' || a === '--no-cache-dir' || a === '-q' || a === '--quiet' || a === '--disable-pip-version-check' || a === '--no-warn-script-location') continue
        else if (a.startsWith('-')) throw new Fail(`ERROR: option ${a} is not supported in this simulation`, 2)
        else {
          const m2 = /^([A-Za-z0-9][A-Za-z0-9._-]*)(\[[^\]]*\])?(.*)$/.exec(a)
          if (m2) reqs.push({ name: m2[1], spec: m2[3], source: '' })
        }
      }
      if (!reqs.length) throw new Fail('ERROR: You must give at least one requirement to install (see "pip help install")', 1)
      const pipOnly = reqs.every((r) => normalisePkg(r.name) === 'pip')
      if (pipOnly) {
        print(ctx, `Requirement already satisfied: pip in ${sitePackages(m)} (${INDEX.pip.version})`)
        return
      }
      install(ctx, reqs.filter((r) => normalisePkg(r.name) !== 'pip'), 'pip', options)
      return
    }
    case 'uninstall': {
      const names = rest.filter((x) => !x.startsWith('-'))
      const st = mutableState(m)
      for (const n of names.map(normalisePkg)) {
        if (!(n in st.envs[st.active].packages)) {
          print(ctx, `WARNING: Skipping ${n} as it is not installed.`, 'hint')
          continue
        }
        print(ctx, `Found existing installation: ${n} ${st.envs[st.active].packages[n]}`)
        print(ctx, `Uninstalling ${n}-${st.envs[st.active].packages[n]}:`)
        print(ctx, `  Successfully uninstalled ${n}-${st.envs[st.active].packages[n]}`)
        delete st.envs[st.active].packages[n]
      }
      return
    }
    case 'list': {
      const rows = Object.entries({ pip: INDEX.pip.version, ...env.packages }).sort(([a], [b]) => a.localeCompare(b))
      const w = Math.max(7, ...rows.map(([n]) => n.length))
      print(ctx, `${'Package'.padEnd(w)} Version`)
      print(ctx, `${'-'.repeat(w)} ${'-'.repeat(11)}`)
      for (const [n, v] of rows) print(ctx, `${n.padEnd(w)} ${v}`)
      return
    }
    case 'freeze':
      for (const [n, v] of Object.entries(env.packages).sort(([a], [b]) => a.localeCompare(b))) print(ctx, `${n}==${v}`)
      return
    case '--version':
    case '-V':
      print(ctx, `pip ${INDEX.pip.version} from ${sitePackages(m)}/pip (python 3.11)`)
      return
    default:
      throw new Fail(`ERROR: unknown command "${sub ?? ''}"${sub ? '' : ' (try: pip install <package>, pip list)'}`, 1)
  }
}

export function conda(ctx: Ctx, args: string[]) {
  const m = ctx.machine
  const [sub, ...rest] = args
  const flags = rest.filter((a) => a.startsWith('-'))
  const words = rest.filter((a, i) => !a.startsWith('-') && !['-n', '--name', '-c', '--channel'].includes(rest[i - 1]))
  const valueOf = (...names: string[]) => {
    const i = rest.findIndex((a) => names.includes(a))
    return i === -1 ? undefined : rest[i + 1]
  }
  const st = mutableState(m)
  switch (sub) {
    case 'create': {
      const name = valueOf('-n', '--name')
      if (!name) throw new Fail('CondaValueError: either -n NAME or -p PREFIX option required,\ntry "conda create -h" for more details', 1)
      if (st.envs[name]) throw new Fail(`CondaValueError: prefix already exists: ${m.home}/miniconda3/envs/${name}`, 1)
      const pkgs = words.filter((w) => !/^python(=|$)/.test(w))
      print(ctx, `Channels:\n - defaults\nPlatform: linux-64\nCollecting package metadata (repodata.json): done\nSolving environment: done\n\n## Package Plan ##\n\n  environment location: ${m.home}/miniconda3/envs/${name}\n`)
      print(ctx, `The following NEW packages will be INSTALLED:\n\n  python             pkgs/main/linux-64::python-${PYTHON_VERSION}\n  pip                pkgs/main/linux-64::pip-${INDEX.pip.version}`)
      if (!flags.includes('-y') && !flags.includes('--yes')) print(ctx, '\nProceed ([y]/n)? y')
      print(ctx, `\nDownloading and Extracting Packages:\n\nPreparing transaction: done\nVerifying transaction: done\nExecuting transaction: done\n#\n# To activate this environment, use\n#\n#     $ conda activate ${name}\n#\n# To deactivate an active environment, use\n#\n#     $ conda deactivate\n`)
      st.envs[name] = { kind: 'conda', packages: {} }
      if (pkgs.length) {
        const prev = st.active
        st.active = name
        install(ctx, pkgs.map((p) => ({ name: p.split(/[=<>]/)[0], spec: '', source: '' })), 'conda')
        st.active = prev
      }
      return
    }
    case 'activate': {
      const name = words[0] ?? 'base'
      if (!st.envs[name] || st.envs[name].kind === 'venv') throw new Fail(`EnvironmentNameNotFound: Could not find conda environment: ${name}\nYou can list all discoverable environments with \`conda info --envs\`.`, 1)
      st.active = name
      return
    }
    case 'deactivate':
      st.active = 'base'
      return
    case 'install': {
      if (!words.length) throw new Fail('CondaValueError: too few arguments, must supply command line package specs or --file', 1)
      install(ctx, words.map((p) => ({ name: p.split(/[=<>]/)[0], spec: '', source: '' })), 'conda')
      return
    }
    case 'env':
    case 'info': {
      if (sub === 'env' && words[0] !== 'list') throw new Fail('usage: conda env list', 2)
      print(ctx, '# conda environments:\n#')
      for (const [name, env] of Object.entries(st.envs)) {
        if (env.kind === 'venv') continue
        print(ctx, `${name.padEnd(18)}${st.active === name ? '*' : ' '}  ${name === 'base' ? `${m.home}/miniconda3` : `${m.home}/miniconda3/envs/${name}`}`)
      }
      return
    }
    case 'list':
      for (const [n, v] of Object.entries(activeEnv(m).packages)) print(ctx, `${n.padEnd(24)}${v}`)
      return
    case '--version':
      print(ctx, 'conda 24.11.1')
      return
    default:
      throw new Fail(`conda: '${sub ?? ''}' is not a conda command in this simulation (try create, activate, install, env list)`, 2)
  }
}

/** `python -m venv .venv` */
export function createVenv(ctx: Ctx, dir: string) {
  const m = ctx.machine
  const path = abs(m, dir)
  mkdirp(m, `${path}/bin`)
  mkdirp(m, `${path}/lib/python3.11/site-packages`)
  writeFile(m, `${path}/pyvenv.cfg`, `home = /usr/bin\ninclude-system-site-packages = false\nversion = ${PYTHON_VERSION}\n`)
  writeFile(m, `${path}/bin/activate`, '# This file must be used with "source bin/activate"\n')
  const st = mutableState(m)
  st.envs[path] = { kind: 'venv', packages: {}, path }
}

/** `source .venv/bin/activate` (or `. .venv/bin/activate`) */
export function source(ctx: Ctx, args: string[]) {
  const m = ctx.machine
  const file = args[0]
  if (!file) throw new Fail('source: not enough arguments', 1)
  const path = abs(m, file)
  if (!isFile(m, path) && !isDir(m, path)) throw new Fail(`source: no such file or directory: ${file}`, 1)
  const venv = path.replace(/\/bin\/activate$/, '')
  const st = mutableState(m)
  if (!path.endsWith('/bin/activate') || !st.envs[venv]) throw new Fail(`source: ${file} is not something this simulation can source (try .venv/bin/activate)`, 1)
  st.active = venv
}

export function deactivate(ctx: Ctx) {
  const st = mutableState(ctx.machine)
  if (st.envs[st.active]?.kind !== 'venv') throw new Fail('deactivate: command not found (no virtual environment is active)', 127)
  st.active = 'base'
}
