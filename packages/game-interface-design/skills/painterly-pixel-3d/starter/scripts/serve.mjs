// node scripts/serve.mjs [port]
// Serves this folder on 127.0.0.1 and prints the viewer's address. The other scripts use it on any free port.
import { realpathSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

export const ROOT = fileURLToPath(new URL('..', import.meta.url))
const TYPES = {
  '.css': 'text/css',
  '.glsl': 'text/plain',
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
}

// The file behind a request, or null for an address outside this folder.
function locate(url) {
  try {
    const { pathname } = new URL(url, 'http://localhost')
    const file = path.join(ROOT, decodeURIComponent(pathname.endsWith('/') ? `${pathname}index.html` : pathname))
    return file.startsWith(ROOT) ? file : null
  } catch {
    return null
  }
}

async function answer(request, response) {
  const file = locate(request.url)
  const body = file && (await readFile(file).catch(() => null))
  const type = TYPES[path.extname(file ?? '')] ?? 'application/octet-stream'
  response.writeHead(body ? 200 : 404, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' })
  response.end(body ?? 'Not found')
}

// Resolves to { url, close }. Port 0 takes any free one.
export function serve(port = 0) {
  const server = createServer(answer)
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () =>
      resolve({ url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() }),
    )
  })
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { url } = await serve(Number(process.argv[2] ?? 4180))
  console.log(`${url}/?scene=rainy-alley`)
}
