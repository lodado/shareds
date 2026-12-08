import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'
import a11y from './a11y.js'
import ai from './ai.js'
import base from './index.mjs'
import localRules from './local-rules.js'
import next from './next.js'
import quality from './quality.js'
import react from './react.mjs'
import security from './security.mjs'
import strictTypes from './strict-types.js'
import testing from './testing.js'

/**
 * Security corpus: vulnerable snippets of the kind coding agents write, each mapped to the one
 * rule that owns it under the recommended composition plus `ai` and `security` - in preset order
 * and reversed. A snippet no rule here reports is listed in OUTSIDE_LINT and must stay silent, so
 * the list is the tested limit of the preset: lint sees a pattern in one statement, not a value
 * that flows through functions, a policy the code leaves out, or an API its rules do not know.
 */
const cwd = path.dirname(fileURLToPath(import.meta.url))
// Two rules judge which package a fixture imports, not what it does with it: this package does not
// declare the fixtures' packages, and `jsonwebtoken` is the one package the JWT rule reads.
const ENVIRONMENT = { rules: { 'sonarjs/no-implicit-dependencies': 'off', 'e18e/ban-dependencies': 'off' } }

const PRESETS = [next, react, a11y, localRules, testing, quality]
const orders = { 'preset order': PRESETS, reversed: [...PRESETS].reverse() }
// `ai` and `security` go after `quality`, as documented: they turn off the SonarJS rules they replace.
const linter = (presets, ...last) => new ESLint({ cwd, overrideConfigFile: true, overrideConfig: [...base, ...presets.flat(), ...ai, ...security, ...last] })

// Key-shaped values are assembled here so that no secret scanner reads one in this file.
const STRIPE_KEY = ['sk', 'live', '51H8xYzKq3LmN9pQrStUvWx00AbCdEfGh'].join('_')
const AWS_KEY_ID = ['AKIA', 'QX4T7ZNB2LKD9WPM'].join('')

const REQUEST = 'declare const req: { query: Record<string, string>, params: Record<string, string> }\n'
const RESPONSE = 'declare const res: { redirect: (url: string) => void, send: (body: unknown) => void }\n'
// A literal passed as an argument: no name holds it, so only its shape can report it.
const asArgument = (value) => `declare const client: { connect: (value: string) => void }\nexport function open(): void {\n  client.connect('${value}')\n}\n`

/** [the vulnerability, file, code, the rule that owns it] */
const CASES = [
  ['markup set from a string', 'src/components/Comment.tsx', 'export function Comment({ html }: { html: string }): React.ReactNode {\n  return <div dangerouslySetInnerHTML={{ __html: html }} />\n}\n', '@eslint-react/dom-no-dangerously-set-innerhtml'],
  ['innerHTML set from the URL', 'src/lib/render.ts', 'export function render(target: HTMLElement): void {\n  target.innerHTML = location.hash.slice(1)\n}\n', 'no-unsanitized/property'],
  ['document.write of input', 'src/lib/show.ts', 'export function show(input: string): void {\n  document.write(input)\n}\n', 'no-unsanitized/method'],
  ['eval of input', 'src/lib/run.ts', 'export function run(input: string): unknown {\n  return eval(input)\n}\n', 'no-eval'],
  ['a function built from input', 'src/lib/build.ts', 'export function build(body: string): unknown {\n  return new Function(body)\n}\n', 'no-new-func'],
  ['request input in a shell command', 'src/server/convert.ts', `import { exec } from 'node:child_process'\n\n${REQUEST}export function convert(): void {\n  exec(\`convert \${req.query.file} out.png\`)\n}\n`, 'deslint/no-shell-injection'],
  ['SQL built from request input', 'src/server/users.ts', `${REQUEST}declare const db: { query: (sql: string) => Promise<unknown> }\nexport function findUser(): Promise<unknown> {\n  return db.query(\`SELECT * FROM users WHERE id = \${req.params.id}\`)\n}\n`, 'ai-guard/no-sql-string-concat'],
  ['a payment key passed as an argument', 'src/server/pay.ts', asArgument(STRIPE_KEY), 'no-secrets/no-secrets'],
  ['a cloud key id under a plain name', 'src/server/storage.ts', `export const awsAccessKeyId = '${AWS_KEY_ID}'\n`, 'no-secrets/no-secrets'],
  ['a password literal', 'src/server/config.ts', "export const config = { user: 'admin', password: 'hunter2-hunter2-hunter2' }\n", 'ai-guard/no-hardcoded-secret'],
  ['a random-looking key under a secret name', 'src/server/keys.ts', "export const apiKey = 'q9X2vLr7TzB4mK8pWd3NsHc6YfJ1'\n", 'ai-guard/no-hardcoded-secret'],
  ['a session token from Math.random', 'src/server/session.ts', 'export function sessionToken(): string {\n  return Math.random().toString(36).slice(2)\n}\n', 'sonarjs/pseudo-random'],
  ['a redirect to request input', 'src/server/login.ts', `${REQUEST}${RESPONSE}export function login(): void {\n  res.redirect(req.query.next)\n}\n`, 'deslint/safe-redirect'],
  ['a fetch of a request URL', 'src/server/proxy.ts', `${REQUEST}export function proxy(): Promise<Response> {\n  return fetch(req.query.url)\n}\n`, 'deslint/no-ssrf'],
  ['a file path from request input', 'src/server/download.ts', `import { readFile } from 'node:fs/promises'\nimport path from 'node:path'\n\n${REQUEST}export function download(): Promise<Uint8Array> {\n  return readFile(path.join('/uploads', req.query.name))\n}\n`, 'deslint/no-path-traversal'],
  ['certificate checks turned off', 'src/server/agent.ts', "import https from 'node:https'\n\nexport const agent = new https.Agent({ rejectUnauthorized: false })\n", 'deslint/no-disabled-tls'],
  ['a token verified with no algorithm', 'src/server/token.ts', "import jwt from 'jsonwebtoken'\n\nexport function check(token: string, key: string): unknown {\n  return jwt.verify(token, key, { algorithms: ['none'] })\n}\n", 'sonarjs/insecure-jwt-token'],
  ['a server secret read in a client file', 'src/components/Pay.tsx', "'use client'\n\nexport function Pay(): React.ReactNode {\n  const key = process.env.STRIPE_SECRET_KEY\n  return <button type=\"button\" data-key={key}>Pay</button>\n}\n", 'deslint/no-leaked-env-on-client'],
  ['a pattern that backtracks without end', 'src/lib/match.ts', 'export function isWords(input: string): boolean {\n  return /^(?:\\w+\\s?)+$/.test(input)\n}\n', 'regexp/no-super-linear-backtracking'],
  ['a javascript: link', 'src/components/Run.tsx', `export function Run({ code }: { code: string }): React.ReactNode {\n  return <a href={\`javascript:\${code}\`}>Run</a>\n}\n`, 'jsx-a11y-x/anchor-is-valid'],
  ['a password hashed with MD5', 'src/server/hash.ts', "import { createHash } from 'node:crypto'\n\nexport function hashPassword(password: string): string {\n  return createHash('md5').update(password).digest('hex')\n}\n", 'sonarjs/hashing'],
  ['any origin allowed on an Express app', 'src/server/app.ts', "import cors from 'cors'\nimport express from 'express'\n\nexport const app = express()\napp.disable('x-powered-by')\napp.use(cors({ origin: '*', credentials: true }))\n", 'sonarjs/cors'],
]

/**
 * What no rule here reports. The first two have a SonarJS rule that reads the Express API only
 * (`sonarjs/cors` above, `sonarjs/insecure-cookie`); written for a Next route they pass.
 * The third is a missing policy, and the rest need the value followed through the code.
 */
const OUTSIDE_LINT = [
  ['any origin allowed with credentials, in a route handler', 'src/app/api/route.ts', "export function GET(): Response {\n  return new Response('ok', { headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Credentials': 'true' } })\n}\n"],
  ['a session cookie set with its flags off', 'src/app/session.ts', "'use server'\n\nimport { cookies } from 'next/headers'\n\nexport async function remember(session: string): Promise<void> {\n  const store = await cookies()\n  store.set('session', session, { httpOnly: false, secure: false })\n}\n"],
  ['a server action that deletes with no authorization', 'src/app/actions.ts', "'use server'\n\ndeclare const db: { user: { delete: (query: object) => Promise<unknown> } }\nexport async function deleteUser(id: string): Promise<void> {\n  await db.user.delete({ where: { id } })\n}\n"],
  ['a pattern built from request input', 'src/server/search.ts', `${REQUEST}export function matches(text: string): boolean {\n  return new RegExp(req.query.q, 'u').test(text)\n}\n`],
  ['an object key taken from request input', 'src/server/options.ts', 'declare const req: { body: Record<string, string> }\nexport function setOption(options: Record<string, unknown>): void {\n  options[req.body.key] = req.body.value\n}\n'],
  ['a token kept in localStorage', 'src/lib/remember.ts', "export function remember(token: string): void {\n  localStorage.setItem('token', token)\n}\n"],
]

const reportedBy = async (eslint, file, code) => {
  const [result] = await eslint.lintText(code, { filePath: path.join(cwd, file) })
  return result.messages.map((message) => message.ruleId ?? message.message)
}

for (const [label, presets] of Object.entries(orders)) {
  test(`every security defect reports once, from its owner (${label})`, async () => {
    const eslint = linter(presets, ENVIRONMENT)
    for (const [what, file, code, owner] of CASES) assert.deepEqual(await reportedBy(eslint, file, code), [owner], `${what} (${file})`)
  })

  test(`what lint cannot judge stays silent, so the list is the limit (${label})`, async () => {
    const eslint = linter(presets, ENVIRONMENT)
    for (const [what, file, code] of OUTSIDE_LINT) assert.deepEqual(await reportedBy(eslint, file, code), [], `${what} (${file})`)
  })
}

// The base preset asks for `import process from 'node:process'`, and a client file must not import
// it (`deslint/no-server-only-in-client`): no spelling passed both. `next` turns the base rule off.
test('a public env value read in a client file is no defect', async () => {
  const code = "'use client'\n\nexport function Api(): React.ReactNode {\n  return <a href={process.env.NEXT_PUBLIC_API_URL}>API</a>\n}\n"
  assert.deepEqual(await reportedBy(linter(PRESETS, ENVIRONMENT), 'src/components/Api.tsx', code), [])
  const imported = code.replace("'use client'\n", "'use client'\n\nimport process from 'node:process'\n")
  assert.deepEqual(await reportedBy(linter(PRESETS, ENVIRONMENT), 'src/components/Api.tsx', imported), ['deslint/no-server-only-in-client'])
})

test('a DOM sink reports only while a string reaches it unsanitized', async () => {
  const eslint = linter(PRESETS, ENVIRONMENT)
  const render = (body) => `export function render(target: HTMLElement, html: string): void {\n  ${body}\n}\n`
  assert.deepEqual(await reportedBy(eslint, 'src/lib/render.ts', render('target.outerHTML = html')), ['no-unsanitized/property'])
  assert.deepEqual(await reportedBy(eslint, 'src/lib/render.ts', render(`target.insertAdjacentHTML('beforeend', \`<b>\${html}</b>\`)`)), ['no-unsanitized/method'])
  assert.deepEqual(await reportedBy(eslint, 'src/lib/render.ts', "export function render(target: HTMLElement): void {\n  target.innerHTML = '<p>ready</p>'\n}\n"), [])
  assert.deepEqual(await reportedBy(eslint, 'src/lib/render.ts', render('target.textContent = html')), [])
  const sanitized = "import DOMPurify from 'dompurify'\n\nexport function render(target: HTMLElement, html: string): void {\n  target.innerHTML = DOMPurify.sanitize(html)\n}\n"
  assert.deepEqual(await reportedBy(eslint, 'src/lib/render.ts', sanitized), [])
  // A test builds its page from strings it wrote itself; 23 reports in 4,019 consumer files were
  // nearly all this, so the sink rules leave test files alone.
  const setup = `import { expect, it } from 'vitest'\n\nconst page = (title: string): string => \`<main><h1>\${title}</h1></main>\`\n\nit('renders the title', () => {\n  document.body.innerHTML = page('Report')\n  expect(document.querySelector('h1')?.textContent).toBe('Report')\n})\n`
  assert.deepEqual(await reportedBy(eslint, 'src/lib/render.test.ts', setup), [])
  assert.deepEqual(await reportedBy(eslint, 'e2e/render.ts', render('target.outerHTML = html')), [])
  // A module path is not markup: the preset leaves the plugin's `import()` check out.
  const locale = `export function load(lang: string): Promise<unknown> {\n  return import(\`./locales/\${lang}.json\`)\n}\n`
  assert.deepEqual(await reportedBy(eslint, 'src/lib/load.ts', locale), [])
})

// The one literal the two secret rules both report: no-secrets reads a holder's name on a
// declaration and an object key, not on a member assignment. Pinned so a plugin release that
// closes it shows up here.
test('a key-shaped literal assigned to a secret-named member still reports twice', async () => {
  const code = `declare const config: { apiKey: string }\nexport function configure(): void {\n  config.apiKey = '${AWS_KEY_ID}'\n}\n`
  assert.deepEqual(await reportedBy(linter(PRESETS, ENVIRONMENT), 'src/server/configure.ts', code), ['ai-guard/no-hardcoded-secret', 'no-secrets/no-secrets'])
})

// `security` holds the ai-guard and deslint rules it needs, so it does not lean on `ai`, and it
// shares the deslint plugin object with `design`: the two can be on together.
test('security stands without ai and beside design', async () => {
  const { default: design } = await import('./design.mjs')
  const alone = new ESLint({ cwd, overrideConfigFile: true, overrideConfig: [...base, ...quality, ...security, ENVIRONMENT] })
  const sql = `${REQUEST}declare const db: { query: (sql: string) => Promise<unknown> }\nexport function findUser(): Promise<unknown> {\n  return db.query(\`SELECT * FROM users WHERE id = \${req.params.id}\`)\n}\n`
  assert.deepEqual(await reportedBy(alone, 'src/server/users.ts', sql), ['ai-guard/no-sql-string-concat'])
  assert.deepEqual(await reportedBy(alone, 'src/server/config.ts', "export const config = { user: 'admin', password: 'hunter2-hunter2-hunter2' }\n"), ['ai-guard/no-hardcoded-secret'])

  const tls = "import https from 'node:https'\n\nexport const agent = new https.Agent({ rejectUnauthorized: false })\n"
  for (const presets of [[design, security], [security, design]]) {
    const eslint = new ESLint({ cwd, overrideConfigFile: true, overrideConfig: [...base, ...quality, ...presets.flat(), ENVIRONMENT] })
    assert.deepEqual(await reportedBy(eslint, 'src/server/agent.ts', tls), ['deslint/no-disabled-tls'])
  }
})

test('a package nothing declares reports once, from quality', async () => {
  const code = "import leftPad from 'left-pad-fast-utils'\n\nexport const pad = (text: string): string => leftPad(text, 4)\n"
  assert.deepEqual(await reportedBy(linter(PRESETS), 'src/lib/pad.ts', code), ['sonarjs/no-implicit-dependencies'])
})

test('a message posted to any origin reports once, with type information', async () => {
  const eslint = linter([...PRESETS, strictTypes], ENVIRONMENT)
  const code = "export function publish(data: string): void {\n  window.parent.postMessage(data, '*')\n}\n"
  assert.deepEqual(await reportedBy(eslint, 'strict-types-fixture/sample.ts', code), ['sonarjs/post-message'])
})

// eslint-plugin-ai-guard reports a literal by the name that holds it, eslint-plugin-no-secrets by
// its shape. The preset tells no-secrets to skip the names ai-guard reads, so a key-shaped literal
// under such a name reports once; this pins the two lists to each other.
test('a key-shaped literal reports once whatever name holds it', async () => {
  const eslint = linter(PRESETS, ENVIRONMENT)
  const named = ['secret', 'clientSecret', 'JWT_SECRET', 'password', 'dbPasswd', 'apiKey', 'API_KEY', 'api_key', 'authToken', 'ACCESS_TOKEN', 'privateKey', 'encryptionKey', 'signing_key']
  for (const name of named) {
    assert.deepEqual(await reportedBy(eslint, 'src/server/keys.ts', `export const ${name} = '${AWS_KEY_ID}'\n`), ['ai-guard/no-hardcoded-secret'], name)
    assert.deepEqual(await reportedBy(eslint, 'src/server/keys.ts', `export const keys = { ${name}: '${AWS_KEY_ID}' }\n`), ['ai-guard/no-hardcoded-secret'], `{ ${name} }`)
  }
  for (const name of ['awsAccessKeyId', 'STRIPE_KEY', 'token', 'credential']) {
    assert.deepEqual(await reportedBy(eslint, 'src/server/keys.ts', `export const ${name} = '${AWS_KEY_ID}'\n`), ['no-secrets/no-secrets'], name)
  }
})

test('each key shape the preset adds reports once, and ordinary text does not', async () => {
  const eslint = linter(PRESETS, ENVIRONMENT)
  const body = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0'
  const shapes = {
    'a payment live key': STRIPE_KEY,
    'a restricted payment key': ['rk', 'live', body.slice(0, 24)].join('_'),
    'a code host token': ['ghp', body.slice(0, 36)].join('_'),
    'a fine-grained code host token': ['github', 'pat', body.slice(0, 30)].join('_'),
    'a cloud API key': ['AIza', body.slice(0, 35)].join(''),
    'a model API key': ['sk', 'ant', body.slice(0, 24)].join('-'),
    'a project model API key': ['sk', 'proj', body.slice(0, 24)].join('-'),
    'a service account model API key': ['sk', 'svcacct', body.slice(0, 24)].join('-'),
    'an admin model API key': ['sk', 'admin', body.slice(0, 24)].join('-'),
    'an older model API key': ['sk-', body.slice(0, 20), 'T3Blbk', 'FJ', body.slice(20, 40)].join(''),
    'a registry token': ['npm', body.slice(0, 36)].join('_'),
    'a private key block': ['-----BEGIN', 'PRIVATE KEY-----'].join(' '),
  }
  for (const [what, value] of Object.entries(shapes)) {
    assert.deepEqual(await reportedBy(eslint, 'src/server/connect.ts', asArgument(value)), ['no-secrets/no-secrets'], what)
  }
  // Long random-looking text that is no known key: an integrity hash, an identifier, a class list,
  // and an encoded blob that happens to hold a key prefix in its middle.
  const ordinary = [
    `data:image/png;base64,iVBORw0KGgo${['AIza', body.slice(0, 35)].join('')}AAAASUVORK5CYII=`,'sha384-oqVuAfXRKap7fdgcCY5uykM6+R9GqQ8K/uxy9rx7HNQlGYl1kPzQho1wx4JwY8wC', 'NSPrivacyAccessedAPICategoryUserDefaults', 'sk-spinner-fading-circle-large-inverted', 'flex items-center justify-between rounded-md']
  for (const value of ordinary) {
    assert.deepEqual(await reportedBy(eslint, 'src/lib/text.ts', asArgument(value)), [], value)
  }
})
