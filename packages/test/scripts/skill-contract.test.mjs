import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
// eslint-disable-next-line test/no-import-node-test -- package test script intentionally uses node --test.
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const packageDirectory = dirname(dirname(fileURLToPath(import.meta.url)))
const skillDirectory = join(packageDirectory, 'skills/test')
const repositoryDirectory = dirname(dirname(packageDirectory))

test('ships the frontend test contract with its required BVA reference', async () => {
  const [skill, bundledBva, oracleBva] = await Promise.all([
    readFile(join(skillDirectory, 'SKILL.md'), 'utf8'),
    readFile(join(skillDirectory, 'references/bva.md'), 'utf8'),
    readFile(join(repositoryDirectory, 'packages/frontend-oracle-design/skills/frontend-oracle-design/references/bva.md'), 'utf8'),
  ])

  assert.match(skill, /name: test/)
  assert.match(skill, /references\/bva\.md/)
  assert.match(skill, /RED predicates/)
  assert.match(skill, /If a usable existing test exists, reuse it/)
  assert.match(skill, /describe `as`, it `to be` pattern/)
  assert.equal(bundledBva, oracleBva)
})

test('writes type witnesses on the shared boundary axes without a fixed quota', async () => {
  const [skill, bva] = await Promise.all([
    readFile(join(skillDirectory, 'SKILL.md'), 'utf8'),
    readFile(join(skillDirectory, 'references/bva.md'), 'utf8'),
  ])

  // 축은 bva.md가 소유하고, 스킬은 카드가 닫는 축만 번역한다
  assert.match(bva, /## 5\. Type boundaries/)
  assert.match(bva, /Do not create a witness on an axis it does not close/)
  assert.match(skill, /each bva\.md type boundary axis/)

  assert.match(bva, /case count is a complexity signal, not a fixed quota/)
  assert.match(skill, /case count is a complexity signal, not a fixed quota/)
})

test('records judging runs through fod.mjs and leaves model-covered rules to the generated tests', async () => {
  const skill = await readFile(join(skillDirectory, 'SKILL.md'), 'utf8')

  assert.match(skill, /fod\.mjs run red <id>/)
  assert.match(skill, /fod\.mjs run green <id>/)
  assert.match(skill, /GREEN_TESTS_CHANGED/)
  assert.match(skill, /fod\.mjs gen <id>/)
  assert.match(skill, /only\s+for the rules the spec marks `모델 밖`/)
  assert.match(skill, /is a weakened test, and the review rejects it/)
  assert.doesNotMatch(skill, /maxDiffPixels/)
  // the retired card workflow is gone from the test contract
  assert.doesNotMatch(skill, /\b(?:Oracle Card|ORACLE_READY|VALID_RED|NEEDS_DECISION|oracle-run|evidence\.json|TEST_WEAKENED)\b/)
})

test('keeps behavior tests here and delegates screenshot or direct-browser QA', async () => {
  const skill = await readFile(join(skillDirectory, 'SKILL.md'), 'utf8')

  assert.match(skill, /\$frontend-visual-qa/)
  assert.match(skill, /Screenshot comparison[\s\S]{0,80}delegated to/i)
  assert.doesNotMatch(skill, /headless.*`\*\.style\.(?:test|spec)/s)
  assert.match(skill, /does not create a visual baseline or issue `BROWSER_VERIFIED`/)
})

test('scopes qa-agent annotations to API and user scenarios and exempts pure rendering explicitly', async () => {
  const skill = await readFile(join(skillDirectory, 'SKILL.md'), 'utf8')

  // In scope: API-linked network behavior and multi-step user scenarios are annotated.
  assert.match(skill, /\*\*Annotate \(in scope\):\*\*/)
  assert.match(skill, /touches the network[\s\S]{0,120}multi-step user scenario/)

  // Out of scope: pure rendering is skipped with an explicit, auditable marker — not left unannotated.
  assert.match(skill, /\*\*Skip explicitly \(out of scope\):\*\*/)
  assert.match(skill, /pure rendering only/)
  assert.match(skill, /@qa-live-skip: true/)
  assert.match(skill, /explicit and auditable; never leave\s+it silently unannotated/)

  // Boundary guard: a side-effect row is never render-only, and doubt resolves toward annotating.
  assert.match(skill, /\*\*Boundary guard:\*\*/)
  assert.match(skill, /never render-only/)
  assert.match(skill, /When in doubt whether a spec is pure rendering, annotate it in scope/)
})

test('loads async harness guidance only for async tests, outside the generic handoff', async () => {
  const skill = await readFile(join(skillDirectory, 'SKILL.md'), 'utf8')
  const asyncGuide = await readFile(join(skillDirectory, 'references/async-testing.md'), 'utf8')
  assert.match(skill, /For async tests, read.*references\/async-testing\.md/)
  const handoff = skill.split('### Design-to-test handoff')[1].split('## Step 1:')[0]
  assert.doesNotMatch(handoff, /late.response|stale.response|cancellation/i)
  assert.match(asyncGuide, /late response has crossed the controlled boundary/)
  assert.match(asyncGuide, /Test cancellation separately/)
  assert.match(asyncGuide, /Disabling retry.*does not test retry policy/)
})

test('judges existing tests by evidence and never deletes one to reach GREEN', async () => {
  const [skill, audit] = await Promise.all([
    readFile(join(skillDirectory, 'SKILL.md'), 'utf8'),
    readFile(join(skillDirectory, 'references/test-audit.md'), 'utf8'),
  ])

  assert.match(skill, /which existing tests are worth keeping[\s\S]{0,120}references\/test-audit\.md/)
  assert.match(audit, /never justifies deleting a test to get to GREEN/)
  assert.match(audit, /Delete or trim only when the user asked for the removal/)
  // 유지 조건이 삭제 사유보다 우선하고, 위험한 동작은 실패 기록이 없어도 남긴다
  assert.match(audit, /Keep wins over every deletion reason/)
  assert.match(audit, /state, order, count, permission or money behavior/)
  assert.match(audit, /Break the behavior it names and it still passes/)
  assert.match(audit, /A flaky or slow test is not a deletion reason/)
  assert.match(audit, /the verdict is undetermined, not delete/)
  // 실패할 수 없는 테스트는 규칙의 소유자가 아니다: 규칙을 먼저 실제로 검증하는 테스트로 바꾼다
  assert.match(audit, /owns a rule\s+only when breaking that rule makes it fail/)
  assert.match(audit, /replace the\s+test before deleting it/)
  assert.match(audit, /leaves no changes behind/)
})
