import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'
import a11y from './a11y.js'
import ai from './ai.js'
import fsd from './fsd.mjs'
import functional from './functional.mjs'
import base from './index.mjs'
import interaction from './interaction.js'
import localRules from './local-rules.js'
import next from './next.js'
import quality from './quality.js'
import query from './query.js'
import react from './react.mjs'
import strictTypes from './strict-types.js'
import testing from './testing.js'

/**
 * Defect corpus: the spellings coding agents actually produce, each mapped to the one rule that
 * owns it. Under the full composition - in preset order and reversed - every fixture reports that
 * rule exactly once and nothing else, so a defect never goes unreported, never reports twice and
 * never depends on the order a repo spreads its presets in. `ai` is spread last, as documented.
 */
const cwd = path.dirname(fileURLToPath(import.meta.url))
// The fixtures import packages this package does not declare; a consumer declares them.
const ENVIRONMENT = { rules: { 'sonarjs/no-implicit-dependencies': 'off' } }

const PRESETS = [react, next, a11y, localRules, testing, query, quality, fsd, interaction, functional]
const orders = { 'preset order': PRESETS, reversed: [...PRESETS].reverse() }
const linters = Object.fromEntries(
  Object.entries(orders).map(([name, presets]) => [
    name,
    new ESLint({ cwd, overrideConfigFile: true, overrideConfig: [...base, ...presets.flat(), ...ai, ENVIRONMENT] }),
  ]),
)

const component = (body, head = '') => `${head}export function Panel(): React.ReactNode {\n${body}\n}\n`

/** [what the agent wrote, file, code, the rule that owns it] */
const CASES = [
  ['request in a helper beside the component', 'src/components/Orders.tsx', component('  void load()\n  return <ul />', "async function load(): Promise<unknown> {\n  const response = await fetch('/api/orders')\n  return response.json()\n}\n"), '@lodado/local-rules/no-fetch-in-component'],
  ['window.fetch in a component', 'src/components/Orders.tsx', component("  void window.fetch('/api/orders')\n  return <ul />"), '@lodado/local-rules/no-fetch-in-component'],
  ['an HTTP client instance in a component', 'src/components/Orders.tsx', component("  void api.get('/orders')\n  return <ul />", "import ky from 'ky'\n\nconst api = ky.create({ prefixUrl: '/api' })\n\n"), '@lodado/local-rules/no-fetch-in-component'],
  ['an entity importing a feature', 'src/entities/user/model/user.ts', "import { login } from '@/features/auth'\n\nexport const signIn = login\n", '@lodado/local-rules/fsd-layer-direction'],
  ['a sibling slice through import type', 'src/entities/order/model/order.ts', "import type { User } from '@/entities/user'\n\nexport interface Order { user: User }\n", '@lodado/local-rules/fsd-layer-direction'],
  ['a deep import into another slice', 'src/views/login/ui/Page.tsx', "import { LoginForm } from '@/features/auth/ui/LoginForm'\n\nexport const Page = LoginForm\n", '@lodado/local-rules/fsd-no-deep-import'],
  ['an empty catch', 'src/lib/parse.ts', 'export function parse(text: string): unknown {\n  try {\n    return JSON.parse(text)\n  }\n  catch {}\n  return null\n}\n', 'no-empty'],
  ['a swallowed rejection', 'src/lib/save.ts', 'export function save(send: () => Promise<void>): void {\n  send().catch(() => {})\n}\n', '@lodado/local-rules/no-swallowed-rejection'],
  ['a random key while rendering a list', 'src/components/List.tsx', 'export function List({ items }: { items: string[] }): React.ReactNode {\n  return <ul>{items.map((item) => <li key={crypto.randomUUID()}>{item}</li>)}</ul>\n}\n', '@lodado/local-rules/no-nondeterministic-render'],
  ['a double assertion on a payload', 'src/lib/user.ts', 'export interface User { id: string }\nexport function readUser(raw: string): User {\n  return JSON.parse(raw) as unknown as User\n}\n', '@lodado/local-rules/no-response-type-assertion'],
  ['a conditional skip', 'src/lib/save.test.ts', "import { expect, it } from 'vitest'\n\nit.skipIf(Boolean(globalThis.window))('saves', () => {\n  expect(Math.max(1, 2)).toBe(2)\n})\n", '@lodado/local-rules/require-skip-reason'],
  // oracle-ok: fixture of the weak assertion the testing preset must report
  ['a presence-only assertion', 'src/lib/save.test.ts', "import { expect, it } from 'vitest'\n\nit('saves', () => {\n  expect(Math.max(1, 2)).toBeDefined()\n})\n", 'test/no-restricted-matchers'],
  ['a focused unit test', 'src/lib/save.test.ts', "import { expect, it } from 'vitest'\n\nit.only('saves', () => {\n  expect(Math.max(1, 2)).toBe(2)\n})\n", 'test/no-focused-tests'],
  ['a fixed sleep in a test', 'src/lib/save.test.ts', "import { expect, it } from 'vitest'\n\nit('saves', async () => {\n  await new Promise((resolve) => setTimeout(resolve, 100))\n  expect(Math.max(1, 2)).toBe(2)\n})\n", '@lodado/local-rules/no-arbitrary-sleep-in-tests'],
  ['a CSS locator in an e2e spec', 'e2e/checkout.spec.ts', "import { expect, test } from '@playwright/test'\n\ntest('checks out', async ({ page }) => {\n  await expect(page.locator('.btn-primary')).toBeVisible()\n})\n", 'playwright/no-raw-locators'],
  ['a focused e2e test', 'e2e/checkout.spec.ts', "import { expect, test } from '@playwright/test'\n\ntest.only('checks out', async ({ page }) => {\n  await expect(page.getByRole('button')).toBeVisible()\n})\n", 'playwright/no-focused-test'],
  ['a query function without the abort signal', 'src/features/cart/model/useCart.ts', "import { useQuery } from '@tanstack/react-query'\n\nexport function useCart(): unknown {\n  return useQuery({ queryKey: ['cart'], queryFn: () => fetch('/api/cart') }).data\n}\n", '@lodado/local-rules/require-abort-signal-passthrough'],
  ['an async client component', 'src/app/cart/Cart.tsx', "'use client'\n\nexport default async function Cart({ load }: { load: () => Promise<string> }): Promise<React.ReactNode> {\n  const title = await load()\n  return <p>{title}</p>\n}\n", '@next/next/no-async-client-component'],
  ['a live secret key', 'src/lib/stripe.ts', "export const STRIPE_SECRET_KEY = 'sk_live_51HxYzAbCdEfGhIjKlMnOp'\n", 'ai-guard/no-hardcoded-secret'],
  ['an environment read outside config', 'src/features/cart/model/api.ts', "import process from 'node:process'\n\nexport const baseUrl = process.env.API_URL\n", 'node/no-process-env'],
  ['a described disable of a correctness rule', 'src/lib/load.ts', 'export function save(send: () => Promise<void>): void {\n  // eslint-disable-next-line @lodado/local-rules/no-swallowed-rejection -- best effort\n  send().catch(() => {})\n}\n', 'eslint-comments/no-restricted-disable'],
  ['a div acting as a button', 'src/components/Row.tsx', 'export function Row({ onOpen }: { onOpen: () => void }): React.ReactNode {\n  return <div role="button" tabIndex={0} onClick={onOpen} onKeyDown={onOpen}>Open</div>\n}\n', 'jsx-a11y-x/prefer-tag-over-role'],
  ['a select hiding two fixed choices', 'src/components/Billing.tsx', 'export function Billing(): React.ReactNode {\n  return <label>Billing<select name="period"><option value="m">Monthly</option><option value="y">Yearly</option></select></label>\n}\n', '@lodado/local-rules/prefer-radio-for-few-options'],
  ['a confirmation dialog inside an edit dialog', 'src/components/EditProject.tsx', component('  return <Dialog><AlertDialog /></Dialog>', "import { AlertDialog, Dialog } from '@/shared/ui'\n\n"), '@lodado/local-rules/no-nested-dialog'],
  ['a hover style whose focus style removes the outline', 'src/components/Save.tsx', 'export function Save(): React.ReactNode {\n  return <button type="button" className="hover:bg-slate-100 focus:outline-none">Save</button>\n}\n', '@lodado/local-rules/interaction-hover-needs-focus'],
  ['an import nothing reads', 'src/lib/total.ts', "import { helper } from './helper'\n\nexport const value = 1\n", 'unused-imports/no-unused-imports'],
  ['an import nothing reads, in a script', 'src/lib/total.mjs', "import { helper } from './helper.mjs'\n\nexport const value = 1\n", 'unused-imports/no-unused-imports'],
  ['a local nothing reads, in a script', 'src/lib/total.mjs', 'export function total() {\n  const unused = 1\n  return 2\n}\n', 'unused-imports/no-unused-vars'],
  ['a call result nothing reads', 'src/lib/total.ts', 'export function total(read: () => number): number {\n  const unused = read()\n  return 2\n}\n', 'unused-imports/no-unused-vars'],
  ['a value overwritten before it is read', 'src/lib/total.ts', 'export function total(read: () => number): number {\n  let sum = read()\n  sum = 2\n  return sum\n}\n', 'no-useless-assignment'],
  ['a ternary on a condition with two operators', 'src/lib/label.ts', "export function label(a: boolean, b: boolean, c: boolean): string {\n  return (a && b) || c ? 'x' : 'y'\n}\n", '@lodado/local-rules/no-complex-ternary'],
  ['an effect with no written reason', 'src/components/Title.tsx', component("  useEffect(() => {\n    document.title = 'Orders'\n  }, [])\n  return <ul />", "import { useEffect } from 'react'\n\n"), '@lodado/local-rules/require-effect-annotation'],
  ['a first value every branch replaces', 'src/lib/label.ts', "export function label(flag: boolean): string {\n  let text = ''\n  if (flag) {\n    text = 'a'\n  }\n  else {\n    text = 'b'\n  }\n  return text\n}\n", 'no-useless-assignment'],
]

for (const [label, presets] of Object.entries(linters)) {
  test(`every corpus defect reports once, from its owner (${label})`, async () => {
    for (const [what, file, code, owner] of CASES) {
      const [result] = await presets.lintText(code, { filePath: path.join(cwd, file) })
      const reported = result.messages.map((message) => message.ruleId ?? message.message)
      assert.deepEqual(reported, [owner], `${what} (${file})`)
    }
  })
}

// A warning does not fail the lint, so it is printed on every run and never fixed. A local rule
// whose verdict needs no judgement call fails the lint instead.
test('local rules with a certain verdict fail the lint', async () => {
  const blocking = ['@lodado/local-rules/no-complex-ternary', '@lodado/local-rules/require-effect-annotation']
  for (const [what, file, code, owner] of CASES.filter(([, , , rule]) => blocking.includes(rule))) {
    const [result] = await linters['preset order'].lintText(code, { filePath: path.join(cwd, file) })
    assert.deepEqual(result.messages.map((message) => [message.ruleId, message.severity]), [[owner, 2]], what)
  }
})

const TYPED_CASES = [
  ['an assertion laundered through unknown', 'interface Item { id: string }\nexport function read(value: unknown): Item {\n  return value as Item\n}\n', 'ts/no-unsafe-type-assertion'],
  ['a non-null assertion', 'export function find(items: string[]): string {\n  return items.find((item) => item.length > 1)!\n}\n', 'ts/no-non-null-assertion'],
  ['an explicit any', 'export function keep(value: any): unknown {\n  return value\n}\n', 'ts/no-explicit-any'],
  ['a comparison the type rules out', 'export function missing(value: string): boolean {\n  return value === undefined\n}\n', 'ts/no-unnecessary-condition'],
]
const typedOrders = { 'quality first': [...quality, ...strictTypes], 'strict-types first': [...strictTypes, ...quality] }

for (const [label, presets] of Object.entries(typedOrders)) {
  test(`typed corpus defects report once, from strict-types (${label})`, async () => {
    const fixture = path.join(cwd, 'strict-types-fixture/sample.ts')
    const eslint = new ESLint({ cwd, overrideConfigFile: true, overrideConfig: [...base, ...presets] })
    for (const [what, code, owner] of TYPED_CASES) {
      const [result] = await eslint.lintText(code, { filePath: fixture })
      assert.deepEqual(result.messages.map((message) => message.ruleId ?? message.message), [owner], what)
    }
  })
}

// The preset reads the start folder when the config loads, so only a CLI started there shows it.
test('a typed defect reports the same wherever ESLint starts', () => {
  // ESLint reports real paths and macOS tmpdir is a symlink.
  const consumer = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lodado-start-folder-')))
  after(() => fs.rmSync(consumer, { recursive: true, force: true }))
  const folder = path.join(consumer, 'src/features/cart')
  fs.mkdirSync(folder, { recursive: true })
  fs.mkdirSync(path.join(consumer, 'node_modules/@lodado'), { recursive: true })
  fs.symlinkSync(cwd, path.join(consumer, 'node_modules/@lodado/eslint-config'), 'junction')
  fs.writeFileSync(path.join(consumer, 'eslint.config.mjs'), "import base from '@lodado/eslint-config'\nimport strictTypes from '@lodado/eslint-config/strict-types'\n\nexport default [...base, ...strictTypes]\n")
  fs.writeFileSync(path.join(consumer, 'tsconfig.json'), '{ "compilerOptions": { "target": "ES2022", "strict": true, "noEmit": true }, "include": ["src"] }\n')
  fs.writeFileSync(path.join(folder, 'read.ts'), 'interface Item { id: string }\nexport function read(value: unknown): Item {\n  return value as Item\n}\n')

  const eslintBin = path.join(path.dirname(createRequire(import.meta.url).resolve('eslint/package.json')), 'bin/eslint.js')
  const reportedFrom = (start) => {
    const file = path.relative(start, path.join(folder, 'read.ts'))
    const lint = spawnSync(process.execPath, [eslintBin, '--format', 'json', file], { cwd: start, encoding: 'utf8', timeout: 120000 })
    assert.equal(lint.stderr, '', `started in ${path.relative(consumer, start) || 'the project folder'}`)
    return JSON.parse(lint.stdout)[0].messages.map((message) => message.ruleId ?? message.message)
  }
  assert.deepEqual(reportedFrom(consumer), ['ts/no-unsafe-type-assertion'])
  assert.deepEqual(reportedFrom(folder), ['ts/no-unsafe-type-assertion'])
  assert.deepEqual(reportedFrom(path.join(consumer, 'src')), ['ts/no-unsafe-type-assertion'])
})
