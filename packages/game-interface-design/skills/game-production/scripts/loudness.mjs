#!/usr/bin/env node
// Measures integrated loudness and true peak with ffmpeg. It says whether a file fits the mix, never whether it sounds good.
import { spawnSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const FFMPEG = process.env.FFMPEG_PATH ?? 'ffmpeg'
const reading = (text) => (text === '-inf' ? Number.NEGATIVE_INFINITY : Number(text))

export function parseLoudness(report) {
  const summary = report.slice(report.lastIndexOf('Summary:'))
  const lufs = /\bI:\s+(?<value>-?[\d.]+|-inf) LUFS/.exec(summary)
  const peak = /\bPeak:\s+(?<value>-?[\d.]+|-inf) dBFS/.exec(summary)
  if (!lufs || !peak) throw new Error('ffmpeg printed no loudness summary')
  return { lufs: reading(lufs.groups.value), peak: reading(peak.groups.value) }
}

/** What is wrong with a measurement; empty when it fits. */
export function judge({ lufs, peak }, limits) {
  // ebur128 reports silence as -inf or its -70 LUFS gate, and it needs 0.4 s of sound before it measures anything.
  if (lufs <= -70) return [peak > -60 ? 'too short to measure: give at least 0.4 s' : 'silent']
  const [low, high] = [limits.target - limits.tolerance, limits.target + limits.tolerance]
  return [
    ...(lufs < low || lufs > high ? [`${lufs} LUFS is outside ${low} to ${high}`] : []),
    ...(peak > limits.peak ? [`peak ${peak} dBFS is above ${limits.peak}`] : []),
  ]
}

function measure(file) {
  const run = spawnSync(
    FFMPEG,
    ['-nostdin', '-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'],
    { encoding: 'utf8' },
  )
  if (run.status !== 0) throw new Error(`${file}: ${run.error?.message ?? run.stderr.trim().split('\n').at(-1)}`)
  return parseLoudness(run.stderr)
}

function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      target: { type: 'string', default: '-18' },
      tolerance: { type: 'string', default: '2' },
      peak: { type: 'string', default: '-1' },
    },
  })
  const limits = { target: Number(values.target), tolerance: Number(values.tolerance), peak: Number(values.peak) }
  if (positionals.length === 0 || !Object.values(limits).every((limit) => Number.isFinite(limit))) {
    console.error('usage: node loudness.mjs <audio...> [--target=-18] [--tolerance=2] [--peak=-1]')
    return 2
  }
  let failed = 0
  for (const file of positionals) {
    const measured = measure(file)
    const problems = judge(measured, limits)
    failed += problems.length > 0 ? 1 : 0
    const verdict = problems.length > 0 ? `FAIL (${problems.join('; ')})` : 'ok'
    console.log(`${measured.lufs} LUFS  ${measured.peak} dBFS  ${file}  ${verdict}`)
  }
  return failed > 0 ? 1 : 0
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 2
  }
}
