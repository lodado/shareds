/* eslint-disable no-console -- test progress output */
/**
 * RuleTester suite for every rule shipped by this plugin.
 * Run with `node test.js` - RuleTester throws on the first mismatch.
 */
const assert = require('node:assert/strict')
const { Linter, RuleTester } = require('eslint')

const rules = require('./rules')

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: 'module',
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
})

ruleTester.run('no-complex-ternary', rules['no-complex-ternary'], {
  valid: [
    'const label = isOpen ? "close" : "open"',
    'const dir = current.dir === "asc" ? "desc" : "asc"',
    'const view = count > 0 ? renderList() : renderEmpty()',
    'const next = flag ? { key, dir: "asc" } : null',
    // Nesting belongs to core no-nested-ternary; this rule judges only the condition.
    'const dir = a ? (b ? "x" : "y") : "z"',
    'const dir = a ? "x" : b ? "y" : "z"',
    // One operator or one optional chain reads at a glance: 80% of what the wider rule reported
    // in consumer code was one of these, and none of it was rewritten.
    'const label = a && b ? "x" : "y"',
    'const label = a ?? b ? "x" : "y"',
    'const name = user?.name ? user.name : "anon"',
    'const city = user?.address?.city ? "set" : "unset"',
    'const any = items.some((item) => item.done && item.kept) ? "some" : "none"',
    // A callback in the condition is an expression of its own: its operators are not the ternary's.
    'const any = items.some((item) => item.a || item.b || item.c) ? "some" : "none"',
    'const any = items.some(function (item) { return item.a?.b && item.c?.d }) ? "some" : "none"',
    'const any = user?.items.some((item) => item.a || item.b) ? "some" : "none"',
    // Operators in the branches are not the condition.
    'const label = ready ? first ?? second ?? third : fallback?.label',
  ],
  invalid: [
    {
      code: 'const sort = q.sort?.key === key && q.sort.dir === "asc" ? { key, dir: "desc" } : { key, dir: "asc" }',
      errors: [{ messageId: 'complexTest' }],
    },
    {
      code: 'const label = a && b || c ? "x" : "y"',
      errors: [{ messageId: 'complexTest' }],
    },
    {
      code: 'const label = (a && b) === (c || d) ? "x" : "y"',
      errors: [{ messageId: 'complexTest' }],
    },
    {
      code: 'const name = user?.name && user.active ? user.name : "anon"',
      errors: [{ messageId: 'complexTest' }],
    },
    {
      code: 'const same = left?.id === right?.id ? "same" : "other"',
      errors: [{ messageId: 'complexTest' }],
    },
    // The operators around a callback still count; the ones inside it do not.
    {
      code: 'const any = list?.some((item) => item.a || item.b) && ready ? "some" : "none"',
      errors: [{ messageId: 'complexTest', data: { count: 2 } }],
    },
  ],
})

ruleTester.run('require-exact-call-count', rules['require-exact-call-count'], {
  valid: [
    'expect(fetchSpy).toHaveBeenCalledTimes(1)',
    'expect(fetchSpy).not.toHaveBeenCalled()',
    'expect(fetchSpy).not.toBeCalled()',
    'expect(fetchSpy).toHaveBeenCalledWith({ id: "n1" })',
    'expect(fetchSpy.mock.calls.length).toBe(2)',
    'expect(items.length).toBeGreaterThan(0)',
    'expect.soft(spy).toHaveBeenCalledTimes(2)',
    'expect(spy.mock.calls).toHaveLength(2)',
  ],
  invalid: [
    { code: 'expect(fetchSpy).toHaveBeenCalled()', errors: [{ messageId: 'exactCount' }] },
    { code: 'expect(fetchSpy).toBeCalled()', errors: [{ messageId: 'exactCount' }] },
    { code: 'expect(fetchSpy).resolves.toHaveBeenCalled()', errors: [{ messageId: 'exactCount' }] },
    { code: 'expect(fetchSpy.mock.calls.length).toBeGreaterThan(0)', errors: [{ messageId: 'exactLength' }] },
    { code: 'expect(fetchSpy.mock.calls.length).toBeTruthy()', errors: [{ messageId: 'exactLength' }] },
    { code: 'expect.soft(spy).toHaveBeenCalled()', errors: [{ messageId: 'exactCount' }] },
    { code: 'expect(spy.mock.calls.length).not.toBe(0)', errors: [{ messageId: 'exactLength' }] },
    { code: 'expect(spy.mock.calls).not.toHaveLength(0)', errors: [{ messageId: 'exactLength' }] },
    { code: 'expect(spy.mock.calls.length > 0).toBe(true)', errors: [{ messageId: 'exactLength' }] },
  ],
})

ruleTester.run('require-skip-reason', rules['require-skip-reason'], {
  valid: [
    'test("submits once", () => {})',
    '// skip: jsdom cannot observe response ordering - covered by O7 in Playwright\ntest.skip("out of order", () => {})',
    'it.todo("retry recovery") // pending API contract, tracked in ORACLE-12',
    '/* skip: needs a real payment sandbox */\ndescribe.skip("checkout", () => {})',
    '// skip: flaky under CI clock skew\ntest.describe.skip("timers", () => {})',
    '// skip: webkit lacks the clipboard API\n// tracked upstream\ntest.skip("copies", () => {})',
    // Playwright annotations carry their reason as an argument
    {
      code: 'test("copies", async () => { test.skip(browserName === "webkit", "webkit lacks the clipboard API") })',
      filename: 'e2e/a.spec.ts',
    },
    'test("x", { retry: false }, () => {})',
    '// the upload service answers in 40s on cold start\ntest("uploads", { timeout: 60000 }, () => {})',
    'await waitFor(() => expect(save).toHaveBeenCalledTimes(1))',
    'test("x", (ctx) => { ctx.expect(1).toBe(1) })',
    // node:test and Vitest context skips take the reason as their message
    'test("git path", (t) => { t.skip("git is not installed, so the git path cannot be judged") })',
  ],
  invalid: [
    { code: 'test.skip("out of order", () => {})', errors: [{ messageId: 'missingReason' }] },
    { code: 'it.skip("retry", () => {})', errors: [{ messageId: 'missingReason' }] },
    { code: 'it.todo("retry")', errors: [{ messageId: 'missingReason' }] },
    { code: 'describe.skip("checkout", () => {})', errors: [{ messageId: 'missingReason' }] },
    { code: 'test.describe.skip("timers", () => {})', errors: [{ messageId: 'missingReason' }] },
    { code: 'xit("retry", () => {})', errors: [{ messageId: 'missingReason' }] },
    { code: '//\ntest.skip("out of order", () => {})', errors: [{ messageId: 'missingReason' }] },
    // a comment that is not a reason
    { code: '// TODO\ntest.skip("out of order", () => {})', errors: [{ messageId: 'missingReason' }] },
    { code: '// skip: wip\ntest.skip("out of order", () => {})', errors: [{ messageId: 'missingReason' }] },
    {
      code: '/* Copyright 2026 ACME */\n\ndescribe.skip("checkout", () => {})',
      errors: [{ messageId: 'missingReason' }],
    },
    {
      code: '// @ts-expect-error legacy title type here\nit.skip("X", () => {})',
      errors: [{ messageId: 'missingReason' }],
    },
    { code: '// TODO fix this flaky test\nit.skip("X", () => {})', errors: [{ messageId: 'missingReason' }] },
    // conditional, inverted and table skips
    { code: 'test.skipIf(process.env.CI)("uploads", () => {})', errors: [{ messageId: 'missingReason' }] },
    { code: 'it.runIf(false)("uploads", () => {})', errors: [{ messageId: 'missingReason' }] },
    { code: 'describe.skipIf(true)("suite", () => {})', errors: [{ messageId: 'missingReason' }] },
    { code: 'test.skip.each([[1]])("row %s", () => {})', errors: [{ messageId: 'missingReason' }] },
    { code: 'it.fails("rejects", () => {})', errors: [{ messageId: 'missingReason' }] },
    { code: 'test("copies", async () => { test.fail() })', errors: [{ messageId: 'missingReason' }] },
    { code: 'test("x", (ctx) => { ctx.skip() })', errors: [{ messageId: 'missingReason' }] },
    { code: 'test("x", ({ skip }) => { skip() })', errors: [{ messageId: 'missingReason' }] },
    { code: 'it("x", { skip: true }, () => {})', errors: [{ messageId: 'missingWeakeningReason' }] },
    { code: 'it("x", { fails: true }, () => {})', errors: [{ messageId: 'missingWeakeningReason' }] },
    { code: 'it("x", { retry: 5, timeout: 30000 }, () => {})', errors: [{ messageId: 'missingWeakeningReason' }] },
    { code: 'describe("flaky", { retry: 3 }, () => {})', errors: [{ messageId: 'missingWeakeningReason' }] },
    { code: 'it("x", () => {}, 30000)', errors: [{ messageId: 'missingWeakeningReason' }] },
    { code: 'test.describe.configure({ retries: 3 })', errors: [{ messageId: 'missingWeakeningReason' }] },
    { code: 'test.setTimeout(120000)', errors: [{ messageId: 'missingWeakeningReason' }] },
    {
      code: 'await waitFor(() => expect(x).toBe(1), { timeout: 5000 })',
      errors: [{ messageId: 'missingWeakeningReason' }],
    },
    {
      code: 'await expect.poll(() => read(), { timeout: 10000 }).toBe(1)',
      errors: [{ messageId: 'missingWeakeningReason' }],
    },
  ],
})

ruleTester.run('require-effect-annotation', rules['require-effect-annotation'], {
  valid: [
    '// sync: window resize -> local size state, cleanup removes the listener\nuseEffect(() => {}, [])',
    'useEffect(() => {}, []) // sync: analytics SDK page view, no cleanup needed',
    '// sync: IntersectionObserver, cleanup disconnects\nReact.useLayoutEffect(() => {}, [])',
    'useMemo(() => compute(a), [a])',
  ],
  invalid: [
    { code: 'useEffect(() => {}, [])', errors: [{ messageId: 'missingAnnotation' }] },
    { code: 'React.useEffect(() => {}, [])', errors: [{ messageId: 'missingAnnotation' }] },
    { code: 'useLayoutEffect(() => {}, [])', errors: [{ messageId: 'missingAnnotation' }] },
    { code: '// \nuseEffect(() => {}, [])', errors: [{ messageId: 'missingAnnotation' }] },
    { code: '// TODO\nuseEffect(() => {}, [])', errors: [{ messageId: 'missingAnnotation' }] },
    { code: '// wip\nuseEffect(() => {}, [])', errors: [{ messageId: 'missingAnnotation' }] },
    { code: '// @ts-expect-error legacy types\nuseEffect(() => {}, [])', errors: [{ messageId: 'missingAnnotation' }] },
  ],
})

ruleTester.run('no-refetch-in-effect', rules['no-refetch-in-effect'], {
  valid: [
    'const onClick = () => { refetch() }',
    'useEffect(() => { subscribe() }, [])',
    'useEffect(() => {}, [refetch])',
    'useQuery({ queryKey: ["list", filter], queryFn })',
    // a subscription callback reacts to an external system
    'useEffect(() => { socket.onmessage = () => { queryClient.invalidateQueries({ queryKey }) } }, [])',
    'useEffect(() => { const off = bus.subscribe(() => refetch()); return off }, [])',
    'useEffect(() => { window.addEventListener("focus", () => refetch()) }, [])',
  ],
  invalid: [
    {
      code: 'const { refetch: reload } = useTodos()\nuseEffect(() => { reload() }, [filter])',
      errors: [{ messageId: 'refetchInEffect' }],
    },
    {
      code: 'useEffect(() => { queryClient.invalidateQueries({ queryKey: ["list"] }) }, [filter])',
      errors: [{ messageId: 'refetchInEffect' }],
    },
    {
      code: 'React.useEffect(() => { void (async () => { await refetch() })() }, [filter])',
      errors: [{ messageId: 'refetchInEffect' }],
    },
    { code: 'useEffect(() => { refetch() }, [filter])', errors: [{ messageId: 'refetchInEffect' }] },
    { code: 'useEffect(() => { query.refetch() }, [filter])', errors: [{ messageId: 'refetchInEffect' }] },
    { code: 'useLayoutEffect(() => { refetch() }, [filter])', errors: [{ messageId: 'refetchInEffect' }] },
    { code: 'useEffect(() => { if (filter) { refetch() } }, [filter])', errors: [{ messageId: 'refetchInEffect' }] },
  ],
})

ruleTester.run('no-use-client-above-leaf', rules['no-use-client-above-leaf'], {
  valid: [
    { code: "'use client'\nexport const Button = () => null", filename: 'app/ui/Button.tsx' },
    { code: 'export default function Page() {}', filename: 'app/page.tsx' },
    { code: "'use client'\nexport const useThing = () => null", filename: 'src/app/(shop)/cart/model/useThing.ts' },
    { code: "'use strict'\nexport default function Page() {}", filename: 'app/page.tsx' },
  ],
  invalid: [
    {
      code: "'use client'\nexport default function Page() {}",
      filename: 'app/page.tsx',
      errors: [{ messageId: 'clientBoundaryTooHigh' }],
    },
    {
      code: "'use client'\nexport default function Layout({ children }) { return children }",
      filename: 'src/app/(shop)/cart/layout.tsx',
      errors: [{ messageId: 'clientBoundaryTooHigh' }],
    },
    {
      code: "'use client'\nexport default function Template({ children }) { return children }",
      filename: 'app/dashboard/template.jsx',
      errors: [{ messageId: 'clientBoundaryTooHigh' }],
    },
    {
      code: "'use client'\nexport default function NotFound() { return null }",
      filename: 'app/not-found.tsx',
      errors: [{ messageId: 'clientBoundaryTooHigh' }],
    },
  ],
})

ruleTester.run('no-arbitrary-sleep-in-tests', rules['no-arbitrary-sleep-in-tests'], {
  valid: [
    { code: 'await waitFor(() => expect(save).toHaveBeenCalledTimes(1))', filename: 'form.test.tsx' },
    { code: 'vi.advanceTimersByTime(1000)', filename: 'form.test.tsx' },
    { code: 'deferred.resolve(response)', filename: 'form.test.tsx' },
    { code: 'await waitForRequest(page)', filename: 'e2e/checkout.spec.ts' },
    // Production code has its own reasons to wait - this rule is about test determinism.
    { code: 'await new Promise((resolve) => setTimeout(resolve, 100))', filename: 'src/retry.ts' },
    // fake timers drive the wait
    {
      code: 'vi.useFakeTimers()\nconst done = new Promise((r) => setTimeout(r, 1000))\nvi.advanceTimersByTime(1000)',
      filename: 'form.test.tsx',
    },
    { code: 'import { timeout } from "./retry"\nexpect(timeout(5)).toBe(5)', filename: 'retry.test.ts' },
    { code: 'await fetchWithTimeout.timeout(5000)', filename: 'retry.test.ts' },
  ],
  invalid: [
    {
      code: 'await new Promise((resolve) => setTimeout(resolve, 100))',
      filename: 'form.test.tsx',
      errors: [{ messageId: 'arbitrarySleep' }],
    },
    { code: 'await sleep(100)', filename: 'form.test.tsx', errors: [{ messageId: 'arbitrarySleep' }] },
    { code: 'await delay(50)', filename: 'e2e/checkout.spec.ts', errors: [{ messageId: 'arbitrarySleep' }] },
    {
      code: 'await new Promise((resolve) => { setTimeout(resolve, 0) })',
      filename: '__tests__/form.js',
      errors: [{ messageId: 'arbitrarySleep' }],
    },
    {
      code: 'import { setTimeout } from "node:timers/promises"\nawait setTimeout(100)',
      filename: 'form.test.ts',
      errors: [{ messageId: 'arbitrarySleep' }],
    },
    {
      code: 'import { setTimeout as wait } from "timers/promises"\nawait wait(100)',
      filename: 'form.test.ts',
      errors: [{ messageId: 'arbitrarySleep' }],
    },
    {
      code: 'import { scheduler } from "node:timers/promises"\nawait scheduler.wait(100)',
      filename: 'form.test.ts',
      errors: [{ messageId: 'arbitrarySleep' }],
    },
    {
      code: 'await new Promise((r) => globalThis.setTimeout(r, 100))',
      filename: 'form.test.ts',
      errors: [{ messageId: 'arbitrarySleep' }],
    },
    { code: 'await utils.sleep(100)', filename: 'form.test.ts', errors: [{ messageId: 'arbitrarySleep' }] },
    {
      code: 'import { sleep } from "../test-utils/wait"\nawait sleep(100)',
      filename: 'form.test.ts',
      errors: [{ messageId: 'arbitrarySleep' }],
    },
    // a helper in test support is reported where it is defined
    {
      code: 'export const waitMs = (ms) => new Promise((r) => setTimeout(r, ms))',
      filename: 'src/test-utils/wait.ts',
      errors: [{ messageId: 'arbitrarySleep' }],
    },
  ],
})

ruleTester.run('no-fetch-in-component', rules['no-fetch-in-component'], {
  valid: [
    'export const loadItem = (id) => fetch(`/api/items/${id}`)',
    'const Item = ({ data }) => <li>{data.name}</li>',
    'const Panel = ({ id }) => { const { data } = useQuery({ queryKey: ["item", id], queryFn: loadItem }); return <div>{data}</div> }',
    'export async function GET() { return fetch("/api/items") }',
    // an api-layer factory is not a component, whatever its casing
    'export const Repository = () => ({ list: () => fetch("/api/items") })',
    // a prop named fetch is not the global
    'const Item = ({ fetch }) => { fetch(); return <li /> }',
    '"use server"\nexport async function Save() { await fetch("/api/save"); return <p /> }',
    {
      code: 'const Item = () => <li />\nit("loads", async () => { await fetch("/api/x") })',
      filename: 'Item.test.tsx',
    },
    'const Item = ({ res }) => { res.json(); return <li /> }',
  ],
  invalid: [
    { code: 'export function Feed() { fetch("/feed"); return null }', errors: [{ messageId: 'transportInComponent' }] },
    {
      code: 'const load = async () => (await fetch("/api/orders")).json()\nexport const Orders = () => { load(); return <ul /> }',
      errors: [{ messageId: 'transportInComponent' }],
    },
    {
      code: 'const Panel = () => { const request = fetch; request("/api/x"); return <div /> }',
      errors: [{ messageId: 'transportInComponent' }],
    },
    {
      code: 'const Panel = () => { window.fetch("/api/x"); globalThis.fetch("/api/y"); return <div /> }',
      errors: [{ messageId: 'transportInComponent' }, { messageId: 'transportInComponent' }],
    },
    {
      code: 'import ky from "ky"\nexport const Panel = () => { ky.get("/api/x"); return <div /> }',
      errors: [{ messageId: 'transportInComponent' }],
    },
    {
      code: 'import axios from "axios"\nconst api = axios.create({ baseURL: "/api" })\nexport const Panel = () => { api.get("/x"); return <div /> }',
      errors: [{ messageId: 'transportInComponent' }],
    },
    {
      code: 'const Item = ({ id }) => { const onClick = () => { fetch(`/api/items/${id}`) }; return <button onClick={onClick} /> }',
      errors: [{ messageId: 'transportInComponent' }],
    },
    {
      code: 'function Panel() { useEffect(() => { fetch("/api/x") }, []); return <div /> }',
      errors: [{ messageId: 'transportInComponent' }],
    },
    {
      code: 'const Panel = () => { axios.get("/api/x"); return <div /> }',
      errors: [{ messageId: 'transportInComponent' }],
    },
    {
      code: 'const row = () => { fetch("/api/x"); return <tr /> }',
      errors: [{ messageId: 'transportInComponent' }],
    },
  ],
})

ruleTester.run('require-abort-signal-passthrough', rules['require-abort-signal-passthrough'], {
  valid: [
    'useQuery({ queryKey: key, queryFn: ({ signal }) => fetch(url, { signal }) })',
    'useQuery({ queryKey: key, queryFn: ({ signal }) => fetch(url, { signal: signal }) })',
    'useQuery({ queryKey: key, queryFn: ({ signal: abortSignal }) => fetch(url, { signal: abortSignal }) })',
    'useQuery({ queryKey: key, queryFn: ({ signal: abortSignal = fallback }) => fetch(url, { signal: abortSignal }) })',
    'useQuery({ queryKey: key, queryFn: ({ signal }) => client.get(url, { signal }) })',
    'useQuery({ queryKey: key, queryFn: ({ signal }) => fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) }) })',
    'useQuery({ queryKey: key, queryFn: ({ signal }) => { const init = { signal }; return fetch(url, init) } })',
    'useQuery({ queryKey: key, queryFn: ({ signal }) => fetch(new Request(url, { signal })) })',
    'useQuery({ queryKey: key, queryFn: () => getUser(id) })',
    'useQuery({ queryKey: key, queryFn: async ({ signal }) => { const res = await fetch(url, { method: "POST", signal }); return res.json() } })',
  ],
  invalid: [
    {
      code: 'useQuery({ queryKey: key, queryFn: ({ signal }) => fetch(url) })',
      errors: [{ messageId: 'missingSignalPassthrough' }],
    },
    // deleting the unused `signal` does not silence the rule
    { code: 'useQuery({ queryKey: key, queryFn: () => fetch(url) })', errors: [{ messageId: 'missingSignal' }] },
    { code: 'useQuery({ queryKey: key, queryFn: () => window.fetch(url) })', errors: [{ messageId: 'missingSignal' }] },
    {
      code: 'import ky from "ky"\nuseQuery({ queryKey: key, queryFn: ({ signal }) => ky.get(url).json() })',
      errors: [{ messageId: 'missingSignalPassthrough' }],
    },
    {
      code: 'useQuery({ queryKey: key, queryFn: async ({ signal }) => { const res = await fetch(url, { method: "POST" }); return res.json() } })',
      errors: [{ messageId: 'missingSignalPassthrough' }],
    },
    {
      code: 'useQuery({ queryKey: key, queryFn: ({ signal: abortSignal }) => fetch(url, { signal }) })',
      errors: [{ messageId: 'missingSignalPassthrough' }],
    },
    {
      code: 'useQuery({ queryKey: key, queryFn: ({ signal }) => fetch(url, { signal: otherSignal }) })',
      errors: [{ messageId: 'missingSignalPassthrough' }],
    },
    {
      code: 'useQuery({ queryKey: key, queryFn: ({ signal }) => fetch(url, { ...requestOptions }) })',
      errors: [{ messageId: 'missingSignalPassthrough' }],
    },
  ],
})

ruleTester.run('scenario-test-filename', rules['scenario-test-filename'], {
  valid: [
    { code: 'export const x = 1', filename: 'Button.scenario.test.tsx' },
    { code: 'export const x = 1', filename: 'format.unit.test.ts' },
    { code: 'export const x = 1', filename: 'e2e/checkout.spec.ts' },
    { code: 'export const x = 1', filename: 'e2e/checkout.spec.tsx' },
    { code: 'export const x = 1', filename: 'playwright/checkout.e2e.mjs' },
    { code: 'export const x = 1', filename: 'e2e/checkout.e2e.cjs' },
    { code: 'export const x = 1', filename: 'e2e/checkout.e2e.mts' },
    { code: 'export const x = 1', filename: 'e2e/checkout.e2e.cts' },
    { code: 'export const x = 1', filename: 'src/index.ts' },
    { code: 'export const x = 1', filename: 'src/format.unit.test.mts' },
  ],
  invalid: [
    { code: 'export const x = 1', filename: 'Button.test.tsx', errors: [{ messageId: 'unconventionalName' }] },
    { code: 'export const x = 1', filename: 'src/format.test.ts', errors: [{ messageId: 'unconventionalName' }] },
    { code: 'export const x = 1', filename: 'src/format.test.mts', errors: [{ messageId: 'unconventionalName' }] },
  ],
})

ruleTester.run('fsd-no-deep-import', rules['fsd-no-deep-import'], {
  valid: [
    { code: "import { LoginForm } from '@/features/auth'", filename: '/repo/src/views/login/ui/Page.tsx' },
    { code: "import { auth } from '@/features/auth/index'", filename: '/repo/src/views/login/ui/Page.tsx' },
    { code: "import { repo } from '@/features/auth/index.server'", filename: '/repo/src/app/api/login/route.ts' },
    { code: "import { repo } from '@/features/auth/api/server'", filename: '/repo/src/app/api/login/route.ts' },
    { code: "import { UserRef } from '@/entities/user/@x/order'", filename: '/repo/src/entities/order/model/order.ts' },
    { code: "import { Auth } from '@company/features/auth/ui'", filename: '/repo/src/views/login/ui/Page.tsx' },
    // internal imports within the same slice stay free
    {
      code: "import { store } from '@/features/auth/model/store'",
      filename: '/repo/src/features/auth/ui/LoginForm.tsx',
    },
    { code: "import { store } from '../model/store'", filename: '/repo/src/features/auth/ui/LoginForm.tsx' },
    { code: "import { format } from '@/shared/lib/format-date'", filename: '/repo/src/views/login/ui/Page.tsx' },
  ],
  invalid: [
    {
      code: "import { LoginForm } from '@/features/auth/ui/LoginForm'",
      filename: '/repo/src/views/login/ui/Page.tsx',
      errors: [{ messageId: 'deepImport' }],
    },
    {
      code: "import { store } from '../../../features/auth/model/store'",
      filename: '/repo/src/views/login/ui/Page.tsx',
      errors: [{ messageId: 'deepImport' }],
    },
    // a folder above the repo named like a layer does not hide a relative deep import
    {
      code: "import { store } from '../../../entities/user/model/store'",
      filename: '/home/me/views/shop/src/features/cart/ui/Cart.tsx',
      errors: [{ messageId: 'deepImport' }],
    },
    {
      code: "export { likePost } from '@/features/like/model/mutation'",
      filename: '/repo/src/widgets/feed/index.ts',
      errors: [{ messageId: 'deepImport' }],
    },
  ],
})

ruleTester.run('fsd-no-banned-segments', rules['fsd-no-banned-segments'], {
  valid: [
    { code: 'export {}', filename: '/repo/src/features/auth/ui/LoginForm.tsx' },
    { code: 'export {}', filename: '/repo/src/features/auth/model/useLogin.ts' },
    // outside sliced layers the convention does not apply
    { code: 'export {}', filename: '/repo/src/shared/hooks/useDebounce.ts' },
    // a folder above the repo named like a layer is not a slice
    { code: 'export {}', filename: '/home/me/features/components/src/shared/ui/Button.tsx' },
  ],
  invalid: [
    { code: 'export {}', filename: '/repo/src/features/auth/components/LoginForm.tsx', errors: 1 },
    { code: 'export {}', filename: '/repo/src/features/auth/hooks/useLogin.ts', errors: 1 },
    { code: 'export {}', filename: '/repo/src/entities/product/utils/format.ts', errors: 1 },
    { code: 'export {}', filename: '/home/me/features/shop/src/features/auth/hooks/useLogin.ts', errors: 1 },
  ],
})

ruleTester.run('fsd-no-driver-outside-repository', rules['fsd-no-driver-outside-repository'], {
  valid: [
    { code: "import { drizzle } from 'drizzle-orm'", filename: '/repo/src/shared/api/db/client.ts' },
    { code: "import pg from 'pg'", filename: '/repo/src/entities/product/api/product.repository.ts' },
    { code: "import { sql } from 'drizzle-orm/sql'", filename: '/repo/src/shared/api/db/seed.ts' },
    { code: "import { z } from 'zod'", filename: '/repo/src/app/api/products/route.ts' },
  ],
  invalid: [
    {
      code: "import pg from 'pg'",
      filename: '/repo/src/app/api/products/route.ts',
      errors: [{ messageId: 'driverOutsideBoundary' }],
    },
    {
      code: "import { drizzle } from 'drizzle-orm'",
      filename: '/repo/src/features/like/model/useToggleLike.ts',
      errors: [{ messageId: 'driverOutsideBoundary' }],
    },
    {
      code: "const pg = require('pg')",
      filename: '/repo/src/views/products/ui/Page.tsx',
      errors: [{ messageId: 'driverOutsideBoundary' }],
    },
    {
      code: "import pg from 'pg'",
      filename: '/repo/src/features/seedling/model/seedling.ts',
      errors: [{ messageId: 'driverOutsideBoundary' }],
    },
  ],
})

// RuleTester lints from process.cwd(); a checkout under a folder named db needs its own cwd.
{
  const linter = new Linter({ cwd: '/Users/me/db/shop' })
  const messages = linter.verify(
    "import { drizzle } from 'drizzle-orm'",
    {
      files: ['**/*.ts'],
      languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
      plugins: { local: { rules } },
      rules: { 'local/fsd-no-driver-outside-repository': 'error' },
    },
    { filename: '/Users/me/db/shop/src/features/like/model/useToggleLike.ts' },
  )
  assert.deepEqual(
    messages.map((message) => message.messageId),
    ['driverOutsideBoundary'],
  )
}

/** The state-modeling rules read TypeScript type nodes, so they need the TS parser. */
const typedRuleTester = new RuleTester({
  languageOptions: {
    parser: require('@typescript-eslint/parser'),
    ecmaVersion: 2022,
    sourceType: 'module',
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
})

typedRuleTester.run('fsd-layer-direction', rules['fsd-layer-direction'], {
  valid: [
    { code: "import { Avatar } from '@/entities/user'", filename: '/repo/src/features/cart/ui/Cart.tsx' },
    { code: "import { store } from '../model/store'", filename: '/repo/src/features/cart/ui/Cart.tsx' },
    { code: "import { Button } from '@/shared/ui/button'", filename: '/repo/src/entities/user/ui/Card.tsx' },
    { code: "import { cn } from '../lib/cn'", filename: '/repo/src/shared/ui/Button.tsx' },
    { code: "import { LoginForm } from '@/features/auth'", filename: '/repo/src/app/providers/index.tsx' },
    {
      code: "import type { User } from '@/entities/user/@x/order'",
      filename: '/repo/src/entities/order/model/order.ts',
    },
    { code: "import { Header } from '@/widgets/header'", filename: '/repo/src/_pages/home/ui/Page.tsx' },
    { code: "import { Header } from '@/widgets/header'", filename: '/repo/src/views/home/ui/Page.tsx' },
    // Next routing folders outside src compose FSD layers
    { code: "export { HomePage as default } from '@/_pages/home'", filename: '/repo/app/page.tsx' },
    { code: "export { App as default } from '@/_app'", filename: '/repo/pages/_app.tsx' },
    { code: "import { Auth } from '@company/features/auth'", filename: '/repo/src/features/cart/ui/Cart.tsx' },
    // a monorepo package named shared is not the shared layer
    { code: "import { login } from '@/features/auth'", filename: '/repo/packages/shared/src/lib/util.ts' },
  ],
  invalid: [
    {
      code: "import { login } from '@/features/auth'",
      filename: '/repo/src/entities/user/model/user.ts',
      errors: [{ messageId: 'upward' }],
    },
    {
      code: "import { Avatar } from '@/entities/user'",
      filename: '/repo/src/shared/ui/Header.tsx',
      errors: [{ messageId: 'upward' }],
    },
    {
      code: "import { store } from '@/app/store'",
      filename: '/repo/src/features/cart/model/cart.ts',
      errors: [{ messageId: 'upward' }],
    },
    {
      code: "import { store } from '@/_app/store'",
      filename: '/repo/src/_pages/home/model/home.ts',
      errors: [{ messageId: 'upward' }],
    },
    {
      code: "const load = () => import('@/pages/home')",
      filename: '/repo/src/widgets/nav/ui/Nav.tsx',
      errors: [{ messageId: 'upward' }],
    },
    {
      code: "import { LoginForm } from '@/features/auth'",
      filename: '/repo/src/features/cart/ui/Cart.tsx',
      errors: [{ messageId: 'sibling' }],
    },
    {
      code: "import { LoginForm } from '../../auth'",
      filename: '/repo/src/features/cart/ui/Cart.tsx',
      errors: [{ messageId: 'sibling' }],
    },
    {
      code: "export { LoginForm } from '~/features/auth'",
      filename: '/repo/src/features/cart/index.ts',
      errors: [{ messageId: 'sibling' }],
    },
    {
      code: "import { LoginForm } from 'src/features/auth'",
      filename: '/repo/src/features/cart/ui/Cart.tsx',
      errors: [{ messageId: 'sibling' }],
    },
    {
      code: "import { Home } from '@/views/home'",
      filename: '/repo/src/views/about/ui/Page.tsx',
      errors: [{ messageId: 'sibling' }],
    },
    // type-only imports count, so switching to `import type` is not a fix
    {
      code: "import type { User } from '@/entities/user'",
      filename: '/repo/src/entities/order/model/order.ts',
      errors: [{ messageId: 'sibling' }],
    },
    {
      code: "import { User } from '@/entities/user/@x/order'",
      filename: '/repo/src/entities/cart/model/cart.ts',
      errors: [{ messageId: 'crossImport' }],
    },
    {
      code: "import { User } from '@/entities/user/@x/cart'",
      filename: '/repo/src/features/cart/model/cart.ts',
      errors: [{ messageId: 'crossImport' }],
    },
    {
      code: "import { Home } from '@/features/home/@x/cart'",
      filename: '/repo/src/features/cart/model/cart.ts',
      errors: [{ messageId: 'crossImport' }],
    },
    // a folder above the repo named like a layer does not make every slice the same slice
    {
      code: "import { store } from '../../auth/model/store'",
      filename: '/home/me/views/shop/src/features/cart/ui/Cart.tsx',
      errors: [{ messageId: 'sibling' }],
    },
  ],
})

typedRuleTester.run('require-discriminated-state', rules['require-discriminated-state'], {
  valid: [
    // One member per state - every field belongs to the state that owns it.
    "type S = { status: 'editing'; amount: number } | { status: 'success'; paymentId: string }",
    // A discriminant with no optional siblings is already exhaustive.
    "type S = { status: 'idle' | 'done'; amount: number }",
    // Optional fields without a state discriminant are ordinary props.
    'type Props = { label?: string; icon?: string }',
    // `type` and `kind` name component variants, not lifecycle states
    "interface ButtonProps { type: 'button' | 'submit'; disabled?: boolean }",
    "type BadgeProps = { kind: 'info' | 'warn'; icon?: string }",
  ],
  invalid: [
    {
      code: "type S = { status: 'idle' | 'loading' | 'failure'; data?: Payload; error?: string }",
      errors: [{ messageId: 'optionalSoup' }],
    },
    {
      code: "interface S { phase: 'draft' | 'sent'; sentAt?: string }",
      errors: [{ messageId: 'optionalSoup' }],
    },
    {
      code: "type S = { status: 'idle' | 'loading' | 'failure'; data: User | null; error: string | null }",
      errors: [{ messageId: 'optionalSoup' }],
    },
    {
      code: "type Status = 'idle' | 'loading'\ninterface S { status: Status; data?: User }",
      errors: [{ messageId: 'optionalSoup' }],
    },
  ],
})

typedRuleTester.run('no-boolean-state-flags', rules['no-boolean-state-flags'], {
  valid: [
    "type S = { status: 'loading' | 'error' }",
    // A single flag cannot contradict another one.
    'type S = { isOpen: boolean; label: string }',
    // Framework projections and component props are not locally-owned state.
    'type QueryControls = { hasNextPage: boolean; isFetchingNextPage: boolean }',
    'type QueryState = { hasNextPage: boolean; isFetchingNextPage: boolean }',
    'interface FeedProps { hasNextPage: boolean; isFetchingNextPage: boolean }',
    'function Panel() { const [isOpen, setOpen] = useState(false); return isOpen }',
    // Non-boolean state is not a flag pair.
    'function Panel() { const [isOpen] = useState(false); const [name] = useState("") }',
    // independent toggles set by different handlers are not one flow
    'function Panel() { const [copied, setCopied] = useState(false); const [open, setOpen] = useState(false); const onCopy = () => setCopied(true); const onToggle = () => setOpen(!open) }',
    'function Form() { const [isSubmitting] = useState(false); const [isDone] = useState(false) }',
  ],
  invalid: [
    {
      code: 'type LoadState = { isLoading: boolean; isError: boolean; data: Payload }; function Panel() { useState<LoadState>({ isLoading: false, isError: false, data }) }',
      errors: [{ messageId: 'parallelFlags' }],
    },
    {
      code: 'interface SubmitState { isSubmitting: boolean; isDone: boolean }; function Form() { useState<SubmitState>({ isSubmitting: false, isDone: false }) }',
      errors: [{ messageId: 'parallelFlags' }],
    },
    {
      code: 'function Panel() { useState<Readonly<{ isLoading: boolean; isError: boolean }>>({ isLoading: false, isError: false }) }',
      errors: [{ messageId: 'parallelFlags' }],
    },
    {
      code: 'function Form() { const [isSubmitting, setSubmitting] = useState(false); const [isDone, setDone] = useState(false); const submit = async () => { setSubmitting(true); await save(); setSubmitting(false); setDone(true) } }',
      errors: [{ messageId: 'parallelState' }],
    },
    // the lazy and typed spellings are still boolean state
    {
      code: 'function Form() { const [a, setA] = useState(() => false); const [b, setB] = useState<boolean>(!1); function run() { setA(true); setB(true) } }',
      errors: [{ messageId: 'parallelState' }],
    },
  ],
})

typedRuleTester.run('no-response-type-assertion', rules['no-response-type-assertion'], {
  valid: [
    'const payload = schema.parse(await response.json())',
    // Asserting to unknown still forces narrowing afterwards.
    'const payload = (await response.json()) as unknown',
    'const count = value as number',
    'const cached = cache.get(key) as CartState',
    'const cached = map.get(key) as CartState',
    'const items = useQuery<Item[]>({ queryKey, queryFn })',
    'import { z } from "zod"\nconst schema = z.object<Shape>({})',
  ],
  invalid: [
    {
      code: 'const user = JSON.parse(raw) as unknown as User',
      errors: [{ messageId: 'assertedPayload' }],
    },
    {
      code: 'const user = (await res.json()) as unknown as User',
      errors: [{ messageId: 'assertedPayload' }],
    },
    {
      code: 'const user = (await res.json())! as User',
      errors: [{ messageId: 'assertedPayload' }],
    },
    {
      code: 'const user = await res.json<User>()',
      errors: [{ messageId: 'assertedPayload' }],
    },
    {
      code: 'import axios from "axios"\nconst { data } = await axios.get<User>("/user")',
      errors: [{ messageId: 'assertedPayload' }],
    },
    {
      code: 'import ky from "ky"\nconst user = await ky.get("/user").json<User>()',
      errors: [{ messageId: 'assertedPayload' }],
    },
    {
      code: 'const payload = (await response.json()) as PaymentResponse',
      errors: [{ messageId: 'assertedPayload' }],
    },
    {
      code: 'const cached = JSON.parse(raw) as CartState',
      errors: [{ messageId: 'assertedPayload' }],
    },
  ],
})

typedRuleTester.run('no-action-in-state', rules['no-action-in-state'], {
  valid: [
    // Data-only union members - the action lives beside the state, not inside it.
    "type S = { status: 'loading' } | { status: 'failure'; reason: 'network' }",
    // A callback on an ordinary props object is not a state field.
    'type Props = { onRetry: () => void; label: string }',
    // Union members keyed by presence, not by a state discriminant.
    'type Link = { href: string } | { onClick: () => void }',
    // The hook returns the action as a sibling of the state.
    "function useDetail() { const [state] = useState({ status: 'loading' }); return { state, retry } }",
    // A plain object with handlers and no state discriminant stays a handler map.
    'const handlers = { retry: () => load(), cancel: () => abort() }',
    // a library options object is not state
    "toast({ status: 'error', title: 'Failed', onCloseComplete: () => undefined })",
  ],
  invalid: [
    {
      code: "type S = { status: 'loading' } | { status: 'failure'; retry: () => void }",
      errors: [{ messageId: 'actionInStateType' }],
    },
    {
      code: "type S = { phase: 'idle'; start: () => Promise<void> } | { phase: 'done' }",
      errors: [{ messageId: 'actionInStateType' }],
    },
    {
      code: "const initial = { status: 'failure', retry: () => undefined }",
      errors: [{ messageId: 'actionInStateValue' }],
    },
    {
      code: "setState({ status: 'failure', reservationId: id, retry: load })",
      errors: [{ messageId: 'actionInStateValue' }],
    },
    // base autofix turns object types into interfaces; the rule still sees them
    {
      code: "interface FailureState { status: 'failure'; retry: () => void }",
      errors: [{ messageId: 'actionInStateType' }],
    },
    {
      code: "type S = { status: 'failure'; retry: (() => void) | undefined }",
      errors: [{ messageId: 'actionInStateType' }],
    },
    {
      code: "const failed = { status: 'failure' as const, retry: () => load() }",
      errors: [{ messageId: 'actionInStateValue' }],
    },
  ],
})

typedRuleTester.run('no-derived-state-member', rules['no-derived-state-member'], {
  valid: [
    // Members with no fields differ by tag alone, and there the tag is the whole fact.
    "type S = { status: 'idle' } | { status: 'loading' } | { status: 'success'; data: Payload }",
    // Different data per member is what a discriminated union is for.
    "type S = { status: 'ready'; page: Page } | { status: 'failure'; failure: ListFailure }",
    "type S = { status: 'shipping'; address: Address; fieldErrors: FieldErrors } | { status: 'review'; quote: Quote; agreed: boolean }",
    // `type` / `kind` variant unions (actions, events, nodes) legitimately repeat a payload per variant.
    "type Action = { type: 'increment'; by: number } | { type: 'decrement'; by: number }",
    "type Failure = { kind: 'network'; retryable: boolean } | { kind: 'server'; retryable: boolean }",
    // A union of references is not inspected.
    'type S = Ready | Paging',
  ],
  invalid: [
    {
      code: "type OrderTableState = { status: 'ready'; page: Page<OrderRow> } | { status: 'paging'; page: Page<OrderRow> }",
      errors: [{ messageId: 'sameDataDifferentTag', data: { tag: 'paging', sibling: 'ready', fields: 'page' } }],
    },
    {
      // readonly and field order do not change the data a member carries.
      code: "type S = { readonly status: 'open'; readonly id: Id; readonly draft: Draft } | { status: 'saving'; draft: Draft; id: Id }",
      errors: [{ messageId: 'sameDataDifferentTag', data: { tag: 'saving', sibling: 'open', fields: 'draft, id' } }],
    },
    {
      code: "type S = { phase: 'idle'; attempt: number } | { phase: 'retrying'; attempt: number } | { phase: 'loading'; attempt: number }",
      errors: [{ messageId: 'sameDataDifferentTag' }, { messageId: 'sameDataDifferentTag' }],
    },
  ],
})

console.log(`ok  ${Object.keys(rules).length} rules pass RuleTester`)

// ---------- interaction: pattern contract ----------
ruleTester.run('no-nondeterministic-render', rules['no-nondeterministic-render'], {
  valid: [
    'const Clock = ({ now }) => <time>{now.toISOString()}</time>',
    'const Save = () => <button onClick={() => track(new Date())}>Save</button>',
    'function useCart() { useEffect(() => { setId(crypto.randomUUID()) }, []) }',
    'const Price = ({ value }) => <span>{value.toLocaleString("ko-KR")}</span>',
    'export const expiresAt = (now, ttl) => new Date(now.getTime() + ttl)',
    '// oracle:nondeterminism the footer shows the build year on purpose\nconst Footer = () => <p>{new Date().getFullYear()}</p>',
  ],
  invalid: [
    {
      code: 'const Clock = () => <time>{new Date().toISOString()}</time>',
      errors: [{ messageId: 'nondeterministicRender' }],
    },
    {
      code: 'const Row = ({ item }) => <li key={crypto.randomUUID()}>{item}</li>',
      errors: [{ messageId: 'nondeterministicRender' }],
    },
    {
      code: 'const List = ({ items }) => <ul>{items.map((item) => <li key={crypto.randomUUID()}>{item}</li>)}</ul>',
      errors: [{ messageId: 'nondeterministicRender' }],
    },
    {
      code: 'const Price = ({ value }) => <span>{value.toLocaleString()}</span>',
      errors: [{ messageId: 'nondeterministicRender' }],
    },
    {
      code: 'function useLabel(d) { return new Intl.DateTimeFormat().format(d) }',
      errors: [{ messageId: 'nondeterministicRender' }],
    },
  ],
})

ruleTester.run('no-swallowed-rejection', rules['no-swallowed-rejection'], {
  valid: [
    'load().catch((error) => setStatus({ status: "failure", error }))',
    'load().catch((error) => { throw new LoadError(error) })',
    'load().then(render, (error) => report(error))',
    '// analytics is best effort and must never block checkout\ntrack(event).catch(() => {})',
    'try { run() } catch (error) { report(error) }',
    // a missing file mapped to null is a value the caller handles
    'const current = await readFile(path, "utf8").catch(() => null)',
  ],
  invalid: [
    { code: 'load().catch(() => {})', errors: [{ messageId: 'swallowedRejection' }] },
    { code: 'load().catch(() => undefined)', errors: [{ messageId: 'swallowedRejection' }] },
    {
      code: 'load().catch((error) => { console.error(error); return null })',
      errors: [{ messageId: 'swallowedRejection' }],
    },
    { code: 'load().then(render, () => null)', errors: [{ messageId: 'swallowedRejection' }] },
    {
      code: 'const user = await load().catch((error) => { console.error(error); return null })',
      errors: [{ messageId: 'swallowedRejection' }],
    },
    { code: 'void load().catch(() => undefined)', errors: [{ messageId: 'swallowedRejection' }] },
    {
      code: 'const user = await load().catch((error) => console.error(error))',
      errors: [{ messageId: 'swallowedRejection' }],
    },
  ],
})

ruleTester.run('interaction-pattern-contract', rules['interaction-pattern-contract'], {
  valid: [
    // dialog with name and an Escape handler in the component
    `function Dialog({ onClose }) {
      useEffect(() => { const onKey = (e) => { if (e.key === 'Escape') onClose() }; document.addEventListener('keydown', onKey); return () => document.removeEventListener('keydown', onKey) }, [])
      return <div role="dialog" aria-modal="true" aria-labelledby="t"><h2 id="t">Title</h2></div>
    }`,
    // library primitive owns the contract
    `function Wrapper() { return <Dialog.Content role="dialog" aria-label="x" onEscapeKeyDown={close} /> }`,
    // menu button bound to state with ArrowDown handling
    `function Menu() {
      const [open, setOpen] = useState(false)
      const onKey = (e) => { if (e.key === 'ArrowDown') setOpen(true); if (e.key === 'Escape') setOpen(false) }
      return <button aria-haspopup="menu" aria-expanded={open} onKeyDown={onKey}>작업</button>
    }`,
    // combobox bound + ArrowDown
    `function Combo() {
      const [open, setOpen] = useState(false)
      return <input role="combobox" aria-expanded={open} aria-controls="l" onKeyDown={(e) => { switch (e.key) { case "ArrowDown": setOpen(true); break; case "Escape": setOpen(false); break } }} />
    }`,
    // includes() over an array of keys counts too
    `function List() {
      const onKey = (e) => { if (['ArrowDown', 'ArrowUp'].includes(e.key)) move(e.key) }
      return <ul role="listbox" onKeyDown={onKey}><li role="option" aria-selected={sel === 0}>S</li></ul>
    }`,
    // tabs with arrow handling, tab bound
    `function Tabs() {
      const [i, setI] = useState(0)
      const onKey = (e) => { if (e.key === 'ArrowRight') setI(i + 1); if (e.key === 'ArrowLeft') setI(i - 1) }
      return <div role="tablist"><button role="tab" aria-selected={i === 0} aria-controls="p0" onKeyDown={onKey}>A</button></div>
    }`,
    `function Switch() { const [on, setOn] = useState(false); return <button role="switch" aria-checked={on} onClick={() => setOn(!on)} /> }`,
    `function Faq() { const [open, setOpen] = useState(false); return <button aria-expanded={open} aria-controls="faq" onClick={() => setOpen(!open)}>Q</button> }`,
    // plain button: no pattern
    'const Plain = () => <button onClick={go}>Go</button>',
  ],
  invalid: [
    {
      // menu-button.static-expanded fixture: literal never changes
      code: `function Menu() { const [open, setOpen] = useState(false); return <button aria-haspopup="menu" aria-expanded="false" onKeyDown={(e) => { if (e.key === 'ArrowDown') setOpen(true); if (e.key === 'Escape') setOpen(false) }}>작업</button> }`,
      errors: [
        {
          messageId: 'literalState',
          data: {
            pattern: 'menu-button',
            attribute: 'aria-expanded',
            stateName: 'expanded',
            guidance: 'aria-expanded={open}으로 상태에 바인딩. 리터럴 문자열 금지.',
          },
        },
      ],
    },
    {
      // dialog without a name and without Escape
      code: `function Dialog() { return <div role="dialog" aria-modal="true"><h2>Title</h2></div> }`,
      errors: [{ messageId: 'missingAttribute' }, { messageId: 'missingKeyHandler' }],
    },
    {
      // combobox.no-arrow: no ArrowDown anywhere in the component
      code: `function Combo() { const [open, setOpen] = useState(false); return <input role="combobox" aria-expanded={open} aria-controls="l" onChange={() => setOpen(true)} /> }`,
      errors: [
        {
          messageId: 'missingKeyHandler',
          data: {
            pattern: 'combobox',
            keys: 'ArrowDown/Escape',
            keyHint:
              'ArrowDown / ArrowUp: 닫힘: 열기. 열림: option 이동 · Enter: 활성 option 선택 후 닫기 · Escape: 닫기(열림) / 값 지우기(닫힘, 선택) · Home / End: 입력 커서 처음/끝',
          },
        },
      ],
    },
    {
      // tabs.no-arrow
      code: `function Tabs() { const [i, setI] = useState(0); return <div role="tablist"><button role="tab" aria-selected={i === 0} aria-controls="p0" onClick={() => setI(0)}>A</button></div> }`,
      errors: [{ messageId: 'missingKeyHandler' }],
    },
    {
      // an unrelated string holding the key name is not a handler
      code: `function Tabs() { const analyticsEvent = 'ArrowRight'; const [i, setI] = useState(0); return <div role="tablist"><button role="tab" aria-selected={i === 0} aria-controls="p0" onClick={() => setI(0)}>A</button></div> }`,
      errors: [{ messageId: 'missingKeyHandler' }],
    },
    {
      // one arrow direction is not enough
      code: `function Tabs() { const [i, setI] = useState(0); const onKey = (e) => { if (e.key === 'ArrowRight') setI(i + 1) }; return <div role="tablist"><button role="tab" aria-selected={i === 0} aria-controls="p0" onKeyDown={onKey}>A</button></div> }`,
      errors: [
        {
          messageId: 'missingKeyHandler',
          data: {
            pattern: 'tabs',
            keys: 'ArrowLeft',
            keyHint:
              'Tab: tablist 진입 시 활성 tab 하나만, 다음 Tab은 tabpanel · ArrowRight / ArrowLeft: tab 이동, 순환. 자동 활성화면 즉시 패널 교체 · Home / End: 첫/마지막 tab · Enter / Space: 수동 활성화 모드에서만 패널 교체',
          },
        },
      ],
    },
    {
      code: `const Tab = () => <button role="tab" aria-selected="true">A</button>`,
      errors: [{ messageId: 'literalState' }, { messageId: 'missingAttribute' }],
    },
    {
      code: `const S = () => <div role="switch" aria-checked={true} onClick={toggle} />`,
      errors: [{ messageId: 'literalState' }],
    },
    {
      code: `const S = () => <button role="switch" onClick={toggle} />`,
      errors: [{ messageId: 'missingAttribute' }],
    },
    {
      code: `const L = () => <ul role="listbox"><li role="option">S</li></ul>`,
      errors: [{ messageId: 'missingKeyHandler' }, { messageId: 'missingAttribute' }],
    },
  ],
})

// ---------- interaction: hover needs focus ----------
ruleTester.run('interaction-hover-needs-focus', rules['interaction-hover-needs-focus'], {
  valid: [
    'const A = () => <button className="hover:bg-gray-100 focus-visible:outline-2">x</button>',
    'const A = () => <a href="/x" className="hover:underline focus:underline">x</a>',
    'const A = () => <div role="button" tabIndex={0} className={cn("hover:bg-muted", "focus-visible:ring-2")}>x</div>',
    'const A = ({ on }) => <button className={cn("base", on && "hover:bg-muted", "focus-visible:ring")}>x</button>',
    // hover on a decorative element is fine - nothing focuses it
    'const A = () => <span className="group-hover:opacity-100">x</span>',
    // no hover styling at all
    'const A = () => <button className="rounded px-3">x</button>',
    // focus handled through a shared class the tokens still mention
    'const A = () => <button className="control hover:bg-muted focus-within:ring">x</button>',
    'const Nav = () => <Link href="/a" className="hover:underline focus-visible:underline">A</Link>',
  ],
  invalid: [
    {
      code: 'const A = () => <button className="hover:bg-gray-100">x</button>',
      errors: [{ messageId: 'hoverWithoutFocus', data: { token: 'hover:bg-gray-100' } }],
    },
    {
      code: 'const A = () => <a href="/x" className="underline hover:text-blue-600">x</a>',
      errors: [{ messageId: 'hoverWithoutFocus' }],
    },
    {
      code: 'const A = () => <div role="button" tabIndex={0} className="hover:bg-muted">x</div>',
      errors: [{ messageId: 'hoverWithoutFocus' }],
    },
    {
      code: 'const A = () => <div onClick={go} className={cn("p-2", "md:hover:bg-muted")}>x</div>',
      errors: [{ messageId: 'hoverWithoutFocus' }],
    },
    {
      code: 'const A = ({ active }) => <button className={`base ${active ? "hover:bg-muted" : "hover:bg-gray-50"}`}>x</button>',
      errors: [{ messageId: 'hoverWithoutFocus' }],
    },
    // removing the outline on focus is not a focus style
    {
      code: '<button type="button" className="hover:bg-slate-100 focus:outline-none">Save</button>',
      errors: [{ messageId: 'hoverWithoutFocus' }],
    },
    { code: '<Link href="/a" className="hover:underline">A</Link>', errors: [{ messageId: 'hoverWithoutFocus' }] },
  ],
})

// ---------- interaction: a select with two or three fixed choices ----------
// Boundaries: 1 choice (min-1), 2 (min), 3 (max), 4 (max+1). The first option is a placeholder only
// when disabled, or empty in a required select (the HTML placeholder label option).
ruleTester.run('prefer-radio-for-few-options', rules['prefer-radio-for-few-options'], {
  valid: [
    '<select><option value="a">A</option></select>',
    '<select><option value="a">A</option><option value="b">B</option><option value="c">C</option><option value="d">D</option></select>',
    '<select required><option value="">Choose</option><option value="a">A</option></select>',
    '<select><option disabled="disabled">Choose</option><option value="a">A</option></select>',
    // an "All" option in a filter is a real choice: 4 choices
    '<select><option value="">All statuses</option><option value="open">Open</option><option value="closed">Closed</option><option value="draft">Draft</option></select>',
    // a sold-out size is still shown as a choice: 4 choices
    '<select><option value="s">S</option><option value="m">M</option><option value="l">L</option><option disabled>XL (sold out)</option></select>',
    // the list can grow, so the source does not show the real count
    '<select>{plans.map((plan) => <option key={plan} value={plan}>{plan}</option>)}</select>',
    '<select><option value="a">A</option><option value="b">B</option>{admin && <option value="c">C</option>}</select>',
    '<select><optgroup label="Plans"><option value="a">A</option><option value="b">B</option></optgroup></select>',
    // these already show every choice
    '<select multiple><option value="a">A</option><option value="b">B</option></select>',
    '<select size={3}><option value="a">A</option><option value="b">B</option></select>',
    // a component is judged only when the repo names it
    '<Select><option value="a">A</option><option value="b">B</option></Select>',
  ],
  invalid: [
    {
      code: '<select><option value="m">Monthly</option><option value="y">Yearly</option></select>',
      errors: [{ messageId: 'preferRadio', data: { name: 'select', count: '2' } }],
    },
    {
      code: '<select><option value="" disabled>Choose</option><option value="s">S</option><option value="m">M</option><option value="l">L</option></select>',
      errors: [{ messageId: 'preferRadio', data: { name: 'select', count: '3' } }],
    },
    {
      code: '<select required><option value={``}>Pick</option>{/* billing period */}<option value="m">Monthly</option>{" "}<option value="y">Yearly</option></select>',
      errors: [{ messageId: 'preferRadio', data: { name: 'select', count: '2' } }],
    },
    {
      code: '<select><option hidden value="x">Pick</option><option value="m">Monthly</option><option value="y">Yearly</option></select>',
      errors: [{ messageId: 'preferRadio', data: { name: 'select', count: '2' } }],
    },
    // {false} turns the attribute off
    {
      code: '<select multiple={false} size="1"><option value="a" disabled={false}>A</option><option value="b">B</option></select>',
      errors: [{ messageId: 'preferRadio', data: { name: 'select', count: '2' } }],
    },
    {
      code: '<Form.Select><option value="a">A</option><option value="b">B</option></Form.Select>',
      options: [{ components: ['Form.Select'] }],
      errors: [{ messageId: 'preferRadio', data: { name: 'Form.Select', count: '2' } }],
    },
  ],
})

// ---------- interaction: a dialog opened inside another dialog ----------
ruleTester.run('no-nested-dialog', rules['no-nested-dialog'], {
  valid: [
    '<><Dialog /><AlertDialog /></>',
    // parts of one dialog are not a second dialog, even with a role of their own
    '<Dialog.Root><Dialog.Trigger /><Dialog.Content role="alertdialog"><p>x</p></Dialog.Content></Dialog.Root>',
    '<Dialog><DialogTrigger /><DialogContent role="alertdialog"><DialogTitle>x</DialogTitle></DialogContent></Dialog>',
    '<Dialog><Dialog.Panel>x</Dialog.Panel></Dialog>',
    // a Modal or Drawer hosts its surface as a direct child: React Aria, Joy UI
    '<DialogTrigger><Button /><Modal><Dialog>x</Dialog></Modal></DialogTrigger>',
    '<ModalOverlay><Modal><Dialog role="alertdialog">x</Dialog></Modal></ModalOverlay>',
    '<Modal open={open}><Sheet variant="outlined">x</Sheet></Modal>',
    '<Drawer>{open && <Sheet>x</Sheet>}</Drawer>',
    // a role decided at runtime is not visible in the source
    '<div role={role}><Dialog /></div>',
    // `dialogs` replaces the default list
    { code: '<Dialog><div><Sheet /></div></Dialog>', options: [{ dialogs: ['Modal'] }] },
  ],
  invalid: [
    {
      code: '<Dialog><AlertDialog /></Dialog>',
      errors: [{ messageId: 'nestedDialog', data: { inner: 'AlertDialog', outer: 'Dialog' } }],
    },
    {
      code: '<Dialog><DialogContent>{confirming && <AlertDialog open />}</DialogContent></Dialog>',
      errors: [{ messageId: 'nestedDialog', data: { inner: 'AlertDialog', outer: 'Dialog' } }],
    },
    {
      code: '<Dialog.Root><Dialog.Content><AlertDialog.Root /></Dialog.Content></Dialog.Root>',
      errors: [{ messageId: 'nestedDialog', data: { inner: 'AlertDialog.Root', outer: 'Dialog.Root' } }],
    },
    {
      code: '<dialog open><div role="alertdialog">x</div></dialog>',
      errors: [{ messageId: 'nestedDialog', data: { inner: 'role="alertdialog"', outer: 'dialog' } }],
    },
    // a surface behind another element is a second dialog
    {
      code: '<Modal><div>{() => <Sheet />}</div></Modal>',
      errors: [{ messageId: 'nestedDialog', data: { inner: 'Sheet', outer: 'Modal' } }],
    },
    {
      code: '<Dialog footer={<AlertDialog />} />',
      errors: [{ messageId: 'nestedDialog', data: { inner: 'AlertDialog', outer: 'Dialog' } }],
    },
    // a React Aria dialog opened from inside another dialog
    {
      code: '<Modal><Dialog><DialogTrigger><Modal><Dialog>x</Dialog></Modal></DialogTrigger></Dialog></Modal>',
      errors: [{ messageId: 'nestedDialog', data: { inner: 'Modal', outer: 'Dialog' } }],
    },
    // each nested dialog reports once, against its nearest dialog
    {
      code: '<Dialog><Drawer><div><Sheet /></div></Drawer></Dialog>',
      errors: [
        { messageId: 'nestedDialog', data: { inner: 'Drawer', outer: 'Dialog' } },
        { messageId: 'nestedDialog', data: { inner: 'Sheet', outer: 'Drawer' } },
      ],
    },
    {
      code: '<Modal><Modal /></Modal>',
      options: [{ dialogs: ['Modal'] }],
      errors: [{ messageId: 'nestedDialog', data: { inner: 'Modal', outer: 'Modal' } }],
    },
    {
      code: '<UI.Dialog><div><UI.Dialog /></div></UI.Dialog>',
      options: [{ dialogs: ['UI.Dialog'] }],
      errors: [{ messageId: 'nestedDialog', data: { inner: 'UI.Dialog', outer: 'UI.Dialog' } }],
    },
  ],
})
