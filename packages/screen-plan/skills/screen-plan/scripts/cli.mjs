import { readFile, realpath, writeFile } from 'node:fs/promises'
import { dirname, extname, relative, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { snippet } from './measure.mjs'
import { renderHtml, renderMarkdown } from './render.mjs'
import { validateSpec } from './spec.mjs'

const USAGE = `Usage:
  cli.mjs validate <plan.json>
  cli.mjs render <plan.json> <out.html> [--inline]
  cli.mjs markdown <plan.json> <out.md>
  cli.mjs snippet <frame-selector> <selector>...`

const MIME = { '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' }

const lines = (findings) => findings.map(({ code, path, message }) => `  ${code} ${path}: ${message}`)

async function load(path) {
  const spec = JSON.parse(await readFile(path, 'utf8'))
  const { errors, warnings } = validateSpec(spec)
  const report = [...(errors.length > 0 ? [`${errors.length} error(s)`, ...lines(errors)] : []), ...(warnings.length > 0 ? [`${warnings.length} warning(s)`, ...lines(warnings)] : [])].join('\n')
  if (errors.length > 0) throw new Error(report)
  return { spec, report }
}

async function dataUris(spec, directory) {
  const uris = new Map()
  for (const { image } of spec.screens.flatMap((screen) => screen.captures)) {
    const mime = MIME[extname(image).toLowerCase()]
    if (!mime) throw new Error(`Cannot inline ${image}: use svg, png, jpg, webp or gif.`)
    if (!uris.has(image)) uris.set(image, `data:${mime};base64,${(await readFile(resolve(directory, image))).toString('base64')}`)
  }
  return uris
}

async function render(planPath, outPath, inline) {
  const { spec, report } = await load(planPath)
  const directory = dirname(resolve(planPath))
  const uris = inline ? await dataUris(spec, directory) : null
  const imageSource = (image) => (uris ? uris.get(image) : relative(dirname(resolve(outPath)), resolve(directory, image)))
  await writeFile(outPath, renderHtml(spec, { imageSource }))
  return [report, `Wrote ${outPath}`].filter(Boolean).join('\n')
}

export async function main(args) {
  const [command, first, second, ...rest] = args
  if (command === 'validate' && first && !second) return (await load(first)).report || 'Valid plan'
  if (command === 'render' && second && rest.every((flag) => flag === '--inline')) return render(first, second, rest.length > 0)
  if (command === 'markdown' && second && rest.length === 0) {
    const { spec, report } = await load(first)
    await writeFile(second, renderMarkdown(spec))
    return [report, `Wrote ${second}`].filter(Boolean).join('\n')
  }
  if (command === 'snippet' && second) return snippet([second, ...rest], first)
  throw new Error(USAGE)
}

if (process.argv[1] && (await realpath(process.argv[1])) === (await realpath(fileURLToPath(import.meta.url)))) {
  try {
    process.stdout.write(`${await main(process.argv.slice(2))}\n`)
  } catch (error) {
    process.stderr.write(`${error.message}\n`)
    process.exitCode = 1
  }
}
