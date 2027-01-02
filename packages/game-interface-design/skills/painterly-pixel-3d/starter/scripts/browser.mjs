// Drives the Chrome or Chromium already on this machine with the DevTools protocol over a pipe: no package, no open
// port, and a throwaway profile. CHROME_PATH names the binary when it is somewhere else.
import { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { serve } from './serve.mjs'

// Ctrl+C and kill leave through process.exit(), or nobody would remove the browser's profile.
const STOPS = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 }
Object.entries(STOPS).forEach(([signal, code]) => process.once(signal, () => process.exit(code)))

const PATIENCE = 120_000 // milliseconds for one command; a software renderer needs seconds per frame
const INSTALLED = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
]
// Where browser test runners keep the Chromium they downloaded.
const CACHES = [
  process.env.PLAYWRIGHT_BROWSERS_PATH,
  path.join(homedir(), '.cache/ms-playwright'),
  path.join(homedir(), 'Library/Caches/ms-playwright'),
  path.join(homedir(), 'AppData/Local/ms-playwright'),
]
const IN_CACHE = [
  'chrome-linux64/chrome',
  'chrome-linux/chrome',
  'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
  'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
  'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
  'chrome-win64/chrome.exe',
  'chrome-win/chrome.exe',
]

function findChrome() {
  const { CHROME_PATH } = process.env
  const cached = CACHES.filter((dir) => dir && existsSync(dir)).flatMap((dir) =>
    readdirSync(dir)
      .filter((entry) => entry.startsWith('chromium-'))
      .toSorted((a, b) => b.localeCompare(a, 'en', { numeric: true })) // the newest first
      .flatMap((entry) => IN_CACHE.map((file) => path.join(dir, entry, file))),
  )
  const found = (CHROME_PATH ? [CHROME_PATH] : [...INSTALLED, ...cached]).find((file) => existsSync(file))
  if (found) return found
  if (CHROME_PATH) throw new Error(`CHROME_PATH names ${CHROME_PATH}, which does not exist.`)
  throw new Error('No Chrome or Chromium found. Name its executable in CHROME_PATH.')
}

function flags(profile, { ratio, software, webgl }) {
  return [
    '--headless=new',
    '--remote-debugging-pipe',
    `--user-data-dir=${profile}`,
    `--force-device-scale-factor=${ratio}`,
    '--disable-features=MacAppCodeSignClone', // the copy macOS Chrome starts from now and then fails to load
    // A Chromium that macOS or Linux does not know yet asks for the key store, and waits for the answer for ever.
    '--use-mock-keychain',
    '--password-store=basic',
    '--no-first-run',
    '--no-default-browser-check',
    '--hide-scrollbars',
    '--mute-audio',
    '--ignore-gpu-blocklist',
    '--enable-unsafe-swiftshader', // WebGL 2 on a machine without a GPU
    ...(software ? ['--use-angle=swiftshader'] : []),
    ...(webgl ? [] : ['--disable-3d-apis']),
    // Chrome does not start as root with its sandbox on. It only ever opens the page of this folder.
    ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    'about:blank',
  ]
}

// The protocol: JSON messages that end in a NUL byte, requests on descriptor 3 and answers on descriptor 4.
class Connection {
  // lastWords() is what Chrome has written about itself, for the message when it ends too early.
  constructor(chrome, lastWords) {
    this.chrome = chrome
    this.over = null // the reason, once there is nobody left to talk to
    this.pending = new Map()
    this.listeners = []
    this.last = 0
    this.rest = ''
    chrome.stdio[4].setEncoding('utf8').on('data', (chunk) => this.receive(chunk))
    chrome.stdio[3].on('error', () => {}) // a pipe without a reader: one of the two events below says why
    chrome.once('error', (error) => this.fail(error))
    chrome.once('exit', (code, signal) => this.fail(new Error(`Chrome has ended (${code ?? signal}). ${lastWords()}`)))
  }

  receive(chunk) {
    const messages = (this.rest + chunk).split('\0')
    this.rest = messages.pop()
    messages.map((text) => JSON.parse(text)).forEach((message) => this.handle(message))
  }

  handle({ id, method, params, result, error }) {
    if (method) this.listeners.forEach((listener) => listener(method, params))
    const waiting = this.pending.get(id)
    if (!waiting) return
    this.pending.delete(id)
    clearTimeout(waiting.timer)
    if (error) waiting.reject(new Error(`${waiting.method}: ${error.message}`))
    else waiting.resolve(result)
  }

  fail(error) {
    this.over ??= error
    this.pending.forEach(({ reject, timer }) => {
      clearTimeout(timer)
      reject(error)
    })
    this.pending.clear()
  }

  send(method, params = {}, sessionId = undefined) {
    if (this.over) return Promise.reject(this.over)
    this.last += 1
    const id = this.last
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`${method} took longer than ${PATIENCE / 1000} s`))
      }, PATIENCE)
      this.pending.set(id, { method, resolve, reject, timer })
      this.chrome.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`)
    })
  }
}

const LOADED = `new Promise((done) => {
  if (document.readyState === 'complete') done()
  else addEventListener('load', () => done(), { once: true })
})`

// Warnings and errors of the page, whether logged, thrown or from a request that failed.
function complaint(method, params) {
  if (method === 'Runtime.exceptionThrown') {
    const { exception, text } = params.exceptionDetails
    return exception?.description ?? text
  }
  if (method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(params.type)) {
    return params.args.map((arg) => arg.value ?? arg.description).join(' ')
  }
  if (method === 'Log.entryAdded') {
    const { level, text, url = '' } = params.entry
    // A call that WebGL refuses draws nothing, and to the browser it is a mere warning, like its notes on speed
    if (level === 'error' || text.includes('INVALID_')) return `${text} ${url}`
  }
  return null
}

// Opens url in a window of width x height CSS pixels at the given pixel ratio. calm is a system that asks for less
// motion, and webgl: false a browser that cannot draw in 3D.
// Resolves to { complaints, evaluate(expression), screenshot(), close() }.
async function open(url, { width = 1280, height = 800, ratio = 1, software = false, calm = false, webgl = true }) {
  const program = findChrome()
  const profile = mkdtempSync(path.join(tmpdir(), 'painterly-'))
  const log = path.join(profile, 'chrome.log')
  const errors = openSync(log, 'w')
  const chrome = spawn(program, flags(profile, { ratio, software, webgl }), {
    stdio: ['ignore', 'ignore', errors, 'pipe', 'pipe'],
  })
  closeSync(errors)
  const ended = new Promise((resolve) => chrome.once('close', resolve))
  const lastWords = () => readFileSync(log, 'utf8').trim().split('\n').slice(-4).join('\n')
  const connection = new Connection(chrome, lastWords)
  const complaints = []
  connection.listeners.push((method, params) => {
    const text = complaint(method, params)
    if (text) complaints.push(text)
  })
  const sweep = () => {
    chrome.kill('SIGKILL')
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
  process.once('exit', sweep) // for a script that is stopped half-way
  const close = async () => {
    await connection.send('Browser.close').catch(() => chrome.kill())
    await ended
    process.off('exit', sweep)
    sweep()
  }
  try {
    const { targetId } = await connection.send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await connection.send('Target.attachToTarget', { targetId, flatten: true })
    const send = (method, params) => connection.send(method, params, sessionId)
    await Promise.all(['Runtime.enable', 'Log.enable', 'Page.enable'].map((method) => send(method)))
    // 0 keeps the browser's own pixel ratio. An emulated one is laid out differently and puts a seam in the picture.
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 0, mobile: false })
    if (calm) {
      const features = [{ name: 'prefers-reduced-motion', value: 'reduce' }]
      await send('Emulation.setEmulatedMedia', { features })
    }
    const evaluate = async (expression) => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      })
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
      return result.value
    }
    const screenshot = async () => Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')
    const { errorText } = await send('Page.navigate', { url })
    if (errorText) throw new Error(`${url}: ${errorText}`)
    await evaluate(LOADED)
    return { complaints, evaluate, screenshot, close }
  } catch (error) {
    await close()
    throw error
  }
}

// Serves this folder, opens one of its pages, hands it to work() and closes both again.
// The script exits 1 when the page has logged a warning or an error.
export async function visit(address, screen, work) {
  const site = await serve()
  try {
    const page = await open(`${site.url}${address}`, screen)
    try {
      await work(page)
    } finally {
      await page.close()
    }
    if (page.complaints.length === 0) return
    console.error([...new Set(page.complaints)].join('\n'))
    process.exitCode = 1
  } finally {
    site.close()
  }
}
