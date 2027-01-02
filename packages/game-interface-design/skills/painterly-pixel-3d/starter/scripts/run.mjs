// Runs another tool of this folder and returns its exit code.
import { spawnSync } from 'node:child_process'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const beside = (file) => fileURLToPath(new URL(file, import.meta.url))
// uv brings Pillow and NumPy along; without it they have to be installed
const PYTHONS = [
  ['uv', 'run', '--no-project', '--with', 'pillow', '--with', 'numpy', 'python'],
  [process.platform === 'win32' ? 'python' : 'python3'],
]

export function runNode(script, args, { quiet = false } = {}) {
  const stdio = ['ignore', quiet ? 'ignore' : 'inherit', 'inherit']
  return spawnSync(process.execPath, [beside(script), ...args], { stdio }).status ?? 1
}

export function runPython(script, args) {
  const works = ([command, ...before]) => spawnSync(command, [...before, '-c', 'import numpy, PIL']).status === 0
  const python = PYTHONS.find(works)
  if (!python) throw new Error(`${script} needs uv, or Python 3 with Pillow and NumPy`)
  const [command, ...before] = python
  return spawnSync(command, [...before, beside(script), ...args], { stdio: 'inherit' }).status ?? 1
}
