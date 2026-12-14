import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { access, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { measureBoxes, snippet } from '../skills/screen-plan/scripts/measure.mjs'
import { renderHtml, renderMarkdown } from '../skills/screen-plan/scripts/render.mjs'
import { validateSpec } from '../skills/screen-plan/scripts/spec.mjs'

const packageDirectory = dirname(dirname(fileURLToPath(import.meta.url)))
const skillDirectory = join(packageDirectory, 'skills/screen-plan')
const cli = join(skillDirectory, 'scripts/cli.mjs')
const examplePath = join(skillDirectory, 'examples/study-room/screen-plan.json')

const item = (n, extra = {}) => ({ n, name: `Item ${n}`, box: { x: 10, y: 10 * n, w: 20, h: 5 }, function: 'Shows a value.', ...extra })
const capture = (id, state, items) => ({ id, state, caption: `${id} caption`, image: `shots/${id}.svg`, width: 390, height: 844, items })

// Two screens joined by one main flow and one error flow, with every required state covered or waived.
function validSpec() {
  const waived = { empty: 'Always has content.', loading: 'Rendered from local data.', error: 'No request on this screen.' }
  return {
    title: 'Sample plan',
    screens: [
      {
        id: 'S1',
        name: 'List',
        overview: 'First screen.',
        notApplicable: { empty: waived.empty, loading: waived.loading },
        captures: [
          capture('S1-default', 'default', [
            item(1),
            item(2, { interaction: { trigger: 'Tap', response: 'Opens the detail.', to: 'S2' }, refs: ['P-01'] }),
            item(3, { interaction: { trigger: 'Pull down', response: 'Shows the failure notice.', to: 'S1-error' } }),
          ]),
          capture('S1-error', 'error', [item(1, { interaction: { trigger: 'Tap', response: 'Loads the list again.', to: 'S1-default' } })]),
        ],
      },
      {
        id: 'S2',
        name: 'Detail',
        overview: 'Second screen.',
        notApplicable: waived,
        captures: [capture('S2-default', 'default', [item(1, { interaction: { trigger: 'Tap', response: 'Marks the row.' } }), item(2)])],
      },
    ],
    policies: [{ id: 'P-01', topic: 'Access', rule: 'Signed-in members only.', source: 'Policy v1' }],
    flows: [
      { id: 'F1', name: 'Open a row', kind: 'main', goal: 'Reach the detail.', steps: [{ capture: 'S1-default', item: 2 }, { capture: 'S2-default', item: 1 }] },
      { id: 'F2', name: 'Refresh fails', kind: 'error', goal: 'Recover.', steps: [{ capture: 'S1-default', item: 3 }, { capture: 'S1-error', item: 1 }] },
    ],
    decisions: [{ status: 'confirmed', topic: 'Row order', detail: 'Newest first.', source: 'Meeting 3' }],
  }
}

const codes = (list) => list.map(({ code }) => code)
function errorsAfter(mutate) {
  const spec = validSpec()
  mutate(spec)
  return codes(validateSpec(spec).errors)
}
const firstItems = (spec) => spec.screens[0].captures[0].items

const checks = {
  'a complete spec has no errors and no warnings': () => {
    assert.deepEqual(validateSpec(validSpec()), { errors: [], warnings: [] })
  },
  'a box is rejected just past the image edge and accepted on it': () => {
    assert.deepEqual(errorsAfter((spec) => { firstItems(spec)[0].box = { x: 80, y: 0, w: 20, h: 5 } }), [])
    assert.deepEqual(errorsAfter((spec) => { firstItems(spec)[0].box = { x: 80, y: 0, w: 20.01, h: 5 } }), ['box_out_of_range'])
    assert.deepEqual(errorsAfter((spec) => { firstItems(spec)[0].box = { x: 0, y: 0, w: 0, h: 5 } }), ['box_out_of_range'])
  },
  'item numbers must run 1..k without gaps or repeats': () => {
    assert.deepEqual(errorsAfter((spec) => { firstItems(spec)[2].n = 4 }), ['number_gap', 'unknown_item'])
    assert.deepEqual(errorsAfter((spec) => { spec.screens[1].captures[0].items[1].n = 1 }), ['duplicate_number'])
  },
  'an item needs a function or an interaction, and an interaction needs both halves': () => {
    assert.deepEqual(errorsAfter((spec) => { delete firstItems(spec)[0].function }), ['item_without_description'])
    assert.deepEqual(errorsAfter((spec) => { firstItems(spec)[1].interaction.response = ' ' }), ['incomplete_interaction'])
  },
  'targets, policy references and ids must resolve': () => {
    assert.deepEqual(errorsAfter((spec) => { firstItems(spec)[1].interaction.to = 'S9' }), ['unknown_target', 'broken_flow'])
    assert.deepEqual(errorsAfter((spec) => { firstItems(spec)[1].refs = ['P-99'] }), ['unknown_policy'])
    assert.deepEqual(errorsAfter((spec) => { spec.screens[1].captures[0].id = 'S1' }), ['duplicate_id', 'unknown_capture'])
  },
  'a policy and a confirmed decision need a source': () => {
    assert.deepEqual(errorsAfter((spec) => { spec.policies[0].source = '' }), ['policy_without_source'])
    assert.deepEqual(errorsAfter((spec) => { delete spec.decisions[0].source }), ['decision_without_source'])
    assert.deepEqual(errorsAfter((spec) => { spec.decisions[0] = { status: 'open', topic: 'Sort', detail: 'Waiting.' } }), [])
  },
  'a flow step must use an interactive item and land where the previous step leads': () => {
    assert.deepEqual(errorsAfter((spec) => { spec.flows[0].steps[0].item = 1 }), ['step_without_interaction'])
    assert.deepEqual(errorsAfter((spec) => { spec.flows[0].steps[1].capture = 'S1-error' }), ['broken_flow'])
    // No `to` means the step stays on its screen, so the next step may not jump elsewhere.
    assert.deepEqual(errorsAfter((spec) => { spec.flows[0].steps.push({ capture: 'S1-default', item: 2 }) }), ['broken_flow'])
    // A `to` naming a capture pins that capture, not merely its screen.
    assert.deepEqual(errorsAfter((spec) => { spec.flows[1].steps[1] = { capture: 'S1-default', item: 2 } }), ['broken_flow'])
  },
  'an alternative outcome opens a second route and needs both halves': () => {
    const route = (spec) => {
      firstItems(spec)[1].interaction.alternatives = [{ when: 'The row is gone', response: 'Shows the failure notice.', to: 'S1-error' }]
      spec.flows[0].steps[1] = { capture: 'S1-error', item: 1 }
      spec.flows.push({ id: 'F3', name: 'Detail', kind: 'alternative', steps: [{ capture: 'S2-default', item: 1 }] })
    }
    assert.deepEqual(errorsAfter(route), [])
    const spec = validSpec()
    route(spec)
    const html = renderHtml(spec)
    assert.equal(html.includes('<p class="sp-when">The row is gone</p><p><b>Tap</b> → Shows the failure notice.</p>'), true)
    assert.equal(html.includes('<span class="sp-tag is-a">Otherwise</span>'), true)
    spec.flows[0].steps[0].note = 'Seen once in testing.'
    assert.equal(renderMarkdown(spec).includes('1. List / Item 2: [The row is gone] Tap → Shows the failure notice. (Seen once in testing.)'), true)
    assert.deepEqual(errorsAfter((broken) => { firstItems(broken)[1].interaction.alternatives = [{ when: 'Offline', to: 'S9' }] }), ['incomplete_interaction', 'unknown_target'])
    // A result that names the next capture is shown over the usual one, which merely stays on the screen.
    const stays = validSpec()
    firstItems(stays)[2].interaction = { trigger: 'Pull down', response: 'Refreshes the list.', alternatives: [{ when: 'Offline', response: 'Shows the failure notice.', to: 'S1-error' }] }
    assert.deepEqual(validateSpec(stays).errors, [])
    assert.equal(renderHtml(stays).includes('<p class="sp-when">Offline</p><p><b>Pull down</b> → Shows the failure notice.</p>'), true)
    assert.equal(renderMarkdown(stays).includes('1. List / Item 3: [Offline] Pull down → Shows the failure notice.'), true)
  },
  'a move shows the loading and error captures of the screen it lands on': () => {
    const build = () => {
      const spec = validSpec()
      spec.screens[1].notApplicable = { empty: 'Always has content.' }
      spec.screens[1].captures.push(
        capture('S2-loading', 'loading', [item(1)]),
        capture('S2-error', 'error', [item(1, { interaction: { trigger: 'Tap', response: 'Loads again.', to: 'S2-default' } })]),
      )
      return spec
    }
    const spec = build()
    assert.deepEqual(validateSpec(spec), { errors: [], warnings: [] })
    const html = renderHtml(spec)
    const between = (from, to) => html.slice(html.indexOf(from), html.indexOf(to))
    const opening = between('id="step-F1-1"', 'id="step-F1-2"')
    assert.equal(opening.includes('<li class="sp-pass"><span class="sp-node" aria-hidden="true"></span><a class="sp-thumb" href="#capture-S2-loading"'), true)
    assert.equal(opening.includes('href="#capture-S2-loading"'), true)
    assert.equal(opening.includes('<span class="sp-state is-loading">Loading</span> While it loads'), true)
    assert.equal(opening.includes('href="#capture-S2-error"'), true)
    assert.equal(opening.includes('<span class="sp-state is-error">Error</span> If it fails'), true)
    // The second step stays on its screen, so nothing is loaded after it.
    assert.equal(between('id="step-F1-2"', 'id="flow-F2"').includes('sp-pass'), false)
    // A screen with an error capture but no loading capture is not loaded on the way in, so nothing can fail.
    assert.equal(between('id="step-F2-1"', 'id="screen-S1"').includes('sp-pass'), false)
    // The last step of a flow moves too.
    spec.flows.push({ id: 'F3', name: 'Retry', kind: 'error', steps: [{ capture: 'S2-error', item: 1 }] })
    const retried = renderHtml(spec)
    const closing = retried.slice(retried.indexOf('id="step-F3-1"'), retried.indexOf('id="screen-S1"'))
    assert.equal(closing.includes('href="#capture-S2-loading"'), true)
    assert.equal(closing.includes('href="#capture-S2-error"'), true)
    assert.equal(renderMarkdown(spec).includes('1. List / Item 2: Tap → Opens the detail.\n   - While it loads: S2-loading. If it fails: S2-error.'), true)
    // A move that lands on one of several error captures does not show another of them as its failure.
    const failed = build()
    failed.screens[1].captures.push(capture('S2-offline', 'error', [item(1, { interaction: { trigger: 'Tap', response: 'Loads again.', to: 'S2-default' } })]))
    firstItems(failed)[1].interaction.to = 'S2-offline'
    failed.flows[0].steps[1] = { capture: 'S2-offline', item: 1 }
    const landed = renderHtml(failed)
    const first = landed.slice(landed.indexOf('id="step-F1-1"'), landed.indexOf('id="step-F1-2"'))
    assert.equal(first.includes('href="#capture-S2-loading"'), true)
    assert.equal(first.includes('If it fails'), false)
    // The Markdown line stays inside its list item when the step number has two digits.
    const long = build()
    long.flows[0].steps = [...Array.from({ length: 9 }, () => ({ capture: 'S2-default', item: 1 })), { capture: 'S2-error', item: 1 }]
    assert.equal(renderMarkdown(long).includes('10. Detail / Item 1: Tap → Loads again.\n    - While it loads: S2-loading.'), true)
    // A move that names an overlay capture opens it over a screen that is already drawn.
    const overlay = build()
    overlay.screens[1].captures[0].state = 'overlay'
    firstItems(overlay)[1].interaction.to = 'S2-default'
    const drawn = renderHtml(overlay)
    assert.equal(drawn.slice(drawn.indexOf('id="step-F1-1"'), drawn.indexOf('id="step-F1-2"')).includes('sp-pass'), false)
  },
  'missing states, unvisited screens and a missing error flow are warnings': () => {
    const spec = validSpec()
    delete spec.screens[1].notApplicable.loading
    spec.flows.pop()
    spec.flows[0].steps.pop()
    const result = validateSpec(spec)
    assert.deepEqual(result.errors, [])
    assert.deepEqual(codes(result.warnings), ['missing_state', 'unvisited_screen', 'no_error_flow'])
  },
  'malformed input is reported, not thrown': () => {
    assert.deepEqual(codes(validateSpec(null).errors), ['invalid_spec'])
    assert.deepEqual(codes(validateSpec({ title: 'x', screens: [] }).errors), ['no_screens'])
    assert.deepEqual(codes(validateSpec({ title: 'x', screens: [{ id: 'S1', name: 'A', captures: [{ id: 'c', state: 'odd', image: 'a.png', width: 0, height: 10, items: 'no' }] }] }).errors), [
      'invalid_state',
      'invalid_size',
      'invalid_items',
    ])
  },
  'what the renderers would trip on is an error, and an accepted plan renders': () => {
    assert.deepEqual(errorsAfter((spec) => { spec.screens[0].captures.push(null) }), ['invalid_capture'])
    assert.deepEqual(errorsAfter((spec) => { spec.lang = 'constructor' }), ['invalid_lang'])
    assert.deepEqual(errorsAfter((spec) => { spec.flows[0].id = 'F"1' }), ['invalid_id'])
    assert.deepEqual(errorsAfter((spec) => { spec.screens[1].notApplicable = 'none' }), ['invalid_waiver'])
    assert.deepEqual(errorsAfter((spec) => { spec.screens[1].notApplicable.toString = 'Not a state.' }), ['invalid_waiver'])
    assert.deepEqual(errorsAfter((spec) => { spec.screens[1].notApplicable.success = 'Only the three required states can be waived.' }), ['invalid_waiver'])
    assert.deepEqual(errorsAfter((spec) => { spec.screens[0].captures[0].caption = { text: 'x' } }), ['invalid_text'])
    assert.deepEqual(errorsAfter((spec) => { firstItems(spec)[1].interaction.alternatives = { when: 'a', response: 'b' } }), ['incomplete_interaction'])
    assert.deepEqual(errorsAfter((spec) => { firstItems(spec)[1].refs = 'P-01' }), ['unknown_policy'])
    assert.deepEqual(errorsAfter((spec) => { spec.screens[0].captures[0].width = '390' }), ['invalid_size'])
    // Every optional field left out: the smallest accepted plan must still render both ways.
    const bare = { title: 'Bare', screens: [{ id: 'S1', name: 'Only', captures: [{ id: 'S1-a', state: 'default', image: 'a.png', width: 10, height: 10, items: [] }] }] }
    assert.deepEqual(validateSpec(bare).errors, [])
    assert.equal(renderHtml(bare).includes('id="capture-S1-a"'), true)
    assert.equal(renderMarkdown(bare).startsWith('# Bare'), true)
  },
  'the page pairs every box with its item and escapes spec text': () => {
    const spec = validSpec()
    spec.title = 'Plan <script>alert(1)</script> & more'
    firstItems(spec)[0].name = '"Quoted" <b>name</b>'
    const html = renderHtml(spec)
    assert.equal(html.startsWith('<!DOCTYPE html>'), true)
    assert.equal(html.includes('<script>alert(1)</script>'), false)
    assert.equal(html.includes('Plan &lt;script&gt;alert(1)&lt;/script&gt; &amp; more'), true)
    assert.equal(html.includes('&quot;Quoted&quot; &lt;b&gt;name&lt;/b&gt;'), true)
    assert.equal(html.match(/class="sp-box"/g).length, 6)
    assert.equal(html.match(/<li class="sp-item"/g).length, 6)
    assert.equal(html.match(/<li class="sp-step"/g).length, 4)
    assert.equal(html.includes('id="item-S1-default-2"'), true)
    assert.equal(html.includes('href="#item-S1-default-2"'), true)
    assert.equal(html.includes('href="#policy-P-01"'), true)
    assert.equal(html.includes('left:10%;top:20%;width:20%;height:5%'), true)
    // Attribute context: a caption becomes the image's alt text.
    spec.screens[0].captures[0].caption = '"><img src=x onerror=1>'
    const hostile = renderHtml(spec, { imageSource: () => 'a"b.png' })
    assert.equal(hostile.includes('<img src=x'), false)
    assert.equal(hostile.includes('alt="&quot;&gt;&lt;img src=x onerror=1&gt;"'), true)
    assert.equal(hostile.includes('src="a&quot;b.png"'), true)
  },
  'images are referenced by path unless an inliner is given': () => {
    assert.equal(renderHtml(validSpec()).includes('src="shots/S1-default.svg"'), true)
    const inlined = renderHtml(validSpec(), { imageSource: (image) => `data:image/svg+xml;base64,${image.replace(/\W/g, '')}` })
    assert.equal(inlined.includes('src="data:image/svg+xml;base64,shotsS1defaultsvg"'), true)
    assert.equal(inlined.includes('src="shots/'), false)
  },
  'the page labels follow the spec language': () => {
    assert.equal(renderHtml(validSpec()).includes('>Function<'), true)
    assert.equal(renderHtml({ ...validSpec(), lang: 'ko' }).includes('>기능<'), true)
  },
  'markdown lists each capture as a table and each flow as steps': () => {
    const markdown = renderMarkdown(validSpec())
    assert.equal(markdown.includes('## S1. List'), true)
    assert.equal(markdown.includes('| 2 | Item 2 | Shows a value. | Tap → Opens the detail. → S2 | P-01 |'), true)
    assert.equal(markdown.includes('1. List / Item 2: Tap → Opens the detail.'), true)
    const spec = validSpec()
    firstItems(spec)[0].function = 'A | B\nC'
    assert.equal(renderMarkdown(spec).includes('| 1 | Item 1 | A \\| B C |'), true)
    assert.equal(markdown.includes('## Policies\n\n- **P-01** Access: Signed-in members only. (Policy v1)'), true)
    assert.equal(markdown.includes('## Decisions\n\n- [Confirmed] **Row order** Newest first. (Meeting 3)'), true)
    assert.equal(markdown.includes('- Empty not applicable: Always has content.'), true)
    spec.title = 'A <b>plan</b>'
    assert.equal(renderMarkdown(spec).startsWith('# A &lt;b>plan&lt;/b>'), true)
  },
  'measured rectangles become percentages of the frame': () => {
    const rects = { '#a': { left: 139, top: 211, width: 78, height: 42.2 }, '#frame': { left: 100, top: 0, width: 390, height: 844 } }
    const page = { querySelector: (selector) => (rects[selector] ? { getBoundingClientRect: () => rects[selector] } : null) }
    assert.deepEqual(measureBoxes(['#a', '#missing'], '#frame', page), {
      boxes: { '#a': { x: 10, y: 25, w: 20, h: 5 } },
      missing: ['#missing'],
    })
    assert.deepEqual(measureBoxes(['#a'], '#nope', page), { boxes: {}, missing: ['#nope'] })
    // An element that reaches the frame's far edge: rounding x and w apart would sum to 100.01.
    rects['#edge'] = { left: 101, top: 0, width: 799, height: 10 }
    rects['#wide'] = { left: 100, top: 0, width: 800, height: 100 }
    rects['#hidden'] = { left: 0, top: 0, width: 0, height: 0 }
    assert.deepEqual(measureBoxes(['#edge', '#hidden'], '#wide', page), { boxes: { '#edge': { x: 0.13, y: 0, w: 99.87, h: 10 } }, missing: ['#hidden'] })
    assert.equal(snippet(['#a'], '#frame'), `(${measureBoxes.toString()})(["#a"], "#frame", document)`)
  },
  'the bundled example is valid and renders': async () => {
    const example = JSON.parse(await readFile(examplePath, 'utf8'))
    assert.deepEqual(validateSpec(example), { errors: [], warnings: [] })
    assert.equal(renderHtml(example).includes('class="sp-flow"'), true)
  },
  'the CLI writes a self-contained page and refuses an invalid spec': async () => {
    const directory = await mkdtemp(join(tmpdir(), 'screen-plan-'))
    try {
      const output = join(directory, 'plan.html')
      execFileSync(process.execPath, [cli, 'render', examplePath, output, '--inline'])
      const html = await readFile(output, 'utf8')
      assert.equal(html.includes('src="data:image/svg+xml;base64,'), true)
      assert.equal(/src="(?!data:)/.test(html), false)

      const broken = join(directory, 'broken.json')
      await writeFile(broken, JSON.stringify({ title: 'x', screens: [] }))
      assert.throws(() => execFileSync(process.execPath, [cli, 'validate', broken], { stdio: 'pipe' }), /no_screens/)
      assert.throws(() => execFileSync(process.execPath, [cli, 'render', broken, join(directory, 'no.html')], { stdio: 'pipe' }), /no_screens/)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  },
  'inlining refuses an image outside the plan folder, by path or through a link': async () => {
    const directory = await mkdtemp(join(tmpdir(), 'screen-plan-'))
    try {
      await mkdir(join(directory, 'plan'))
      await writeFile(join(directory, 'secret.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><!-- outside --></svg>')
      await symlink(join(directory, 'secret.svg'), join(directory, 'plan/link.svg'))
      const output = join(directory, 'plan/out.html')
      const planPath = join(directory, 'plan/plan.json')
      const withImage = async (image) => {
        const spec = validSpec()
        for (const shot of spec.screens.flatMap((screen) => screen.captures)) shot.image = image
        await writeFile(planPath, JSON.stringify(spec))
      }
      // A name that merely starts with two dots is inside the folder; a name with # or a space is a path, not a URL.
      for (const [image, src] of [['..shot.svg', '..shot.svg'], ['my shot#1.svg', 'my%20shot%231.svg']]) {
        await writeFile(join(directory, 'plan', image), '<svg xmlns="http://www.w3.org/2000/svg"/>')
        await withImage(image)
        execFileSync(process.execPath, [cli, 'render', planPath, output, '--inline'])
        execFileSync(process.execPath, [cli, 'render', planPath, output])
        assert.equal((await readFile(output, 'utf8')).includes(`src="${src}"`), true, image)
        await rm(output)
      }
      await withImage('absent.svg')
      assert.throws(() => execFileSync(process.execPath, [cli, 'render', planPath, output], { stdio: 'pipe' }), /no such image/)
      await writeFile(planPath, '{ not json')
      assert.throws(() => execFileSync(process.execPath, [cli, 'validate', planPath], { stdio: 'pipe' }), /plan\.json is not valid JSON/)
      for (const image of ['../secret.svg', join(directory, 'secret.svg'), 'link.svg']) {
        await withImage(image)
        assert.throws(() => execFileSync(process.execPath, [cli, 'render', planPath, output, '--inline'], { stdio: 'pipe' }), /outside the plan's folder/, image)
        await assert.rejects(access(output), image)
      }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  },
}

for (const [name, check] of Object.entries(checks)) {
  try {
    await check()
  } catch (error) {
    error.message = `${name}\n${error.message}`
    throw error
  }
}
process.stdout.write(`${Object.keys(checks).length} checks passed\n`)
