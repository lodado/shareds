import { indexSpec, leadsTo, outcomes, resolveTarget, waypoints } from './spec.mjs'

const LABELS = {
  en: {
    flows: 'Flows',
    screens: 'Screens',
    policies: 'Policies',
    decisions: 'Decisions',
    overview: 'Overview',
    function: 'Function',
    interaction: 'Interaction',
    alternative: 'Otherwise',
    policy: 'Policy',
    inFlows: 'In flows',
    goesTo: 'Goes to',
    staysHere: 'Stays on this screen',
    ends: 'End of flow',
    whileLoading: 'While it loads',
    onFailure: 'If it fails',
    notApplicable: 'not applicable',
    updated: 'Updated',
    kinds: { main: 'Main', alternative: 'Alternative', error: 'Error' },
    states: { default: 'Default', empty: 'Empty', loading: 'Loading', error: 'Error', partial: 'Partial', success: 'Success', overlay: 'Overlay' },
    statuses: { open: 'Open', later: 'Later', confirmed: 'Confirmed' },
    columns: { number: 'No.', area: 'Area', id: 'ID', topic: 'Topic', rule: 'Rule', detail: 'Detail', source: 'Source' },
  },
  ko: {
    flows: '흐름',
    screens: '화면',
    policies: '정책',
    decisions: '결정',
    overview: '개요',
    function: '기능',
    interaction: '인터랙션',
    alternative: '다른 결과',
    policy: '정책',
    inFlows: '나오는 흐름',
    goesTo: '이동',
    staysHere: '같은 화면에 머묾',
    ends: '흐름 끝',
    whileLoading: '불러오는 동안',
    onFailure: '실패하면',
    notApplicable: '해당 없음',
    updated: '최근 정리',
    kinds: { main: '기본', alternative: '대안', error: '오류' },
    states: { default: '기본', empty: '빈 상태', loading: '로딩', error: '오류', partial: '일부', success: '완료', overlay: '겹침' },
    statuses: { open: '남은 결정', later: '추후 과제', confirmed: '확정 사항' },
    columns: { number: '번호', area: '영역', id: 'ID', topic: '항목', rule: '내용', detail: '내용', source: '근거' },
  },
}

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ENTITIES[character])
const list = (value) => (Array.isArray(value) ? value : [])
const labelsFor = (spec) => (Object.hasOwn(LABELS, spec.lang ?? 'en') ? LABELS[spec.lang ?? 'en'] : LABELS.en)
const key = (capture, item) => `${capture.id}-${item.n}`
const boxStyle = ({ x, y, w, h }) => `left:${x}%;top:${y}%;width:${w}%;height:${h}%`

/** Every flow step, grouped by the item it points at, so an item can link back to its steps. */
function stepsByItem(spec) {
  const map = new Map()
  for (const flow of list(spec.flows)) {
    flow.steps.forEach((step, position) => {
      const id = `${step.capture}-${step.item}`
      map.set(id, [...(map.get(id) ?? []), { flow, position }])
    })
  }
  return map
}

function targetLink(context, to) {
  const target = resolveTarget(context.index, to)
  const anchor = target.capture ? `capture-${target.capture.id}` : `screen-${target.screen.id}`
  const state = target.capture ? ` · ${context.labels.states[target.capture.state]}` : ''
  return `<a href="#${esc(anchor)}">${esc(target.screen.name)}${esc(state)}</a>`
}

function destinationHtml(context, to) {
  return to === undefined ? '' : ` <span class="sp-to">${esc(context.labels.goesTo)} ${targetLink(context, to)}</span>`
}

function itemRows(context, item) {
  const { labels } = context
  const rows = []
  const row = (kind, label, body) => rows.push(`<p><span class="sp-tag is-${kind}">${esc(label)}</span><span>${body}</span></p>`)
  if (item.function) row('f', labels.function, esc(item.function))
  if (item.interaction) {
    const [usual, ...alternatives] = outcomes(item.interaction)
    row('i', labels.interaction, `<b>${esc(item.interaction.trigger)}</b> → ${esc(usual.response)}${destinationHtml(context, usual.to)}`)
    for (const { when, response, to } of alternatives) row('a', labels.alternative, `<b>${esc(when)}</b> → ${esc(response)}${destinationHtml(context, to)}`)
  }
  const refs = list(item.refs).map((ref) => `<a href="#policy-${esc(ref)}">${esc(ref)}</a>`)
  if (item.policy || refs.length > 0) row('p', labels.policy, [esc(item.policy ?? ''), ...refs].filter(Boolean).join(' '))
  return rows.join('')
}

function itemHtml(context, capture, item) {
  const id = key(capture, item)
  const steps = (context.steps.get(id) ?? []).map(({ flow, position }) => `<a href="#step-${esc(flow.id)}-${position + 1}">${esc(flow.id)} · ${position + 1}</a>`)
  const backlinks = steps.length > 0 ? `<p class="sp-in"><span>${esc(context.labels.inFlows)}</span><span>${steps.join(' ')}</span></p>` : ''
  return `<li class="sp-item" id="item-${esc(id)}" data-item="${esc(id)}" tabindex="0"><span class="sp-no">${item.n}</span><div><h4>${esc(item.name)}</h4>${itemRows(context, item)}${backlinks}</div></li>`
}

function captureHtml(context, capture) {
  const src = esc(context.imageSource(capture.image))
  const boxes = capture.items
    .map((item) => `<a class="sp-box" href="#item-${esc(key(capture, item))}" data-box="${esc(key(capture, item))}" style="${boxStyle(item.box)}" aria-label="${item.n}. ${esc(item.name)}"><span class="sp-no">${item.n}</span></a>`)
    .join('')
  const narrow = capture.height / capture.width > 1.2 ? ' is-narrow' : ''
  const state = `<span class="sp-state is-${esc(capture.state)}">${esc(context.labels.states[capture.state])}</span>`
  return `<div class="sp-shot${narrow}" id="capture-${esc(capture.id)}"><figure class="sp-fig"><div class="sp-frame"><div class="sp-canvas"><img src="${src}" alt="${esc(capture.caption ?? capture.id)}" width="${capture.width}" height="${capture.height}" loading="lazy">${boxes}</div></div><figcaption>${state} ${esc(capture.caption ?? '')}</figcaption></figure><ol class="sp-items">${capture.items.map((item) => itemHtml(context, capture, item)).join('')}</ol></div>`
}

function coverageHtml(context, screen) {
  const { labels } = context
  const captured = screen.captures.map((capture) => `<a class="sp-state is-${esc(capture.state)}" href="#capture-${esc(capture.id)}">${esc(labels.states[capture.state])}</a>`)
  const waived = Object.entries(screen.notApplicable ?? {}).map(([state, reason]) => `<span class="sp-waived"><b>${esc(labels.states[state] ?? state)}</b> ${esc(labels.notApplicable)}: ${esc(reason)}</span>`)
  return `<p class="sp-coverage">${[...captured, ...waived].join('')}</p>`
}

function screenHtml(context, screen) {
  const overview = screen.overview ? `<div class="sp-overview"><h3>${esc(context.labels.overview)}</h3><p>${esc(screen.overview)}</p></div>` : ''
  return `<section class="sp-screen" id="screen-${esc(screen.id)}"><p class="sp-eyebrow">${esc(screen.id)}</p><h2>${esc(screen.name)}</h2>${overview}${coverageHtml(context, screen)}${screen.captures.map((capture) => captureHtml(context, capture)).join('')}</section>`
}

// The image is inset by `pad` on every side so a number badge on an edge element is not clipped.
const THUMB = { width: 176, maxHeight: 280, pad: 12 }
const PASS = { width: 116, maxHeight: 150, pad: 8 }

/** How far a capture drawn `size.width` wide slides up so `box` sits in the middle of the window. */
function windowOn(capture, box, size) {
  const fullHeight = (size.width * capture.height) / capture.width
  const height = Math.min(fullHeight, size.maxHeight)
  const centre = box ? ((box.y + box.h / 2) / 100) * fullHeight : 0
  return { height: Math.round(height) + size.pad * 2, offset: Math.round(Math.min(Math.max(centre - height / 2, 0), fullHeight - height)) }
}

const thumbImage = (context, capture) => `<img src="${esc(context.imageSource(capture.image))}" alt="" width="${capture.width}" height="${capture.height}" loading="lazy">`

/** A fixed-width thumbnail of the step's capture, slid vertically so the marked item stays in view. */
function thumbHtml(context, capture, item) {
  const { height, offset } = windowOn(capture, item.box, THUMB)
  return `<a class="sp-thumb" href="#item-${esc(key(capture, item))}" style="height:${height}px"><span class="sp-canvas" style="transform:translateY(-${offset}px)">${thumbImage(context, capture)}<span class="sp-mark" style="${boxStyle(item.box)}"><span class="sp-no">${item.n}</span></span></span></a>`
}

/** A smaller, unmarked thumbnail of a capture the flow passes, with what it is under it. */
function passThumb(context, capture, label) {
  if (!capture) return ''
  const { height, offset } = windowOn(capture, capture.items[0]?.box, PASS)
  const state = `<span class="sp-state is-${esc(capture.state)}">${esc(context.labels.states[capture.state])}</span>`
  return `<a class="sp-thumb" href="#capture-${esc(capture.id)}" style="height:${height}px" aria-label="${esc(capture.caption ?? capture.id)}"><span class="sp-canvas" style="transform:translateY(-${offset}px)">${thumbImage(context, capture)}</span></a><p>${state} ${esc(label)}</p>`
}

/** What the move after a step passes: the skeleton while it loads and the screen shown if it fails. */
function passHtml(context, outcome) {
  const { loading, error } = waypoints(context.index, outcome)
  if (!loading) return ''
  return `<li class="sp-pass">${passThumb(context, loading, context.labels.whileLoading)}${passThumb(context, error, context.labels.onFailure)}</li>`
}

function nextLabel(context, to, last) {
  if (to !== undefined) return `${esc(context.labels.goesTo)} ${targetLink(context, to)}`
  return esc(last ? context.labels.ends : context.labels.staysHere)
}

const located = (context, step) => {
  const found = context.index.captures.get(step.capture)
  return { ...found, item: found.capture.items.find((candidate) => candidate.n === step.item) }
}

/**
 * The result this step shows: the one that lands on the next step, or the usual one at the end.
 * A result that names the next capture wins over one that only stays on the same screen.
 */
function shownOutcome(context, current, nextStep) {
  const all = outcomes(current.item.interaction)
  if (!nextStep) return all[0]
  const next = located(context, nextStep)
  const named = all.find((outcome) => outcome.to !== undefined && resolveTarget(context.index, outcome.to)?.capture === next.capture)
  return named ?? all.find((outcome) => leadsTo(context.index, outcome, current, next)) ?? all[0]
}

function stepHtml(context, flow, step, position) {
  const current = located(context, step)
  const { capture, screen, item } = current
  const outcome = shownOutcome(context, current, flow.steps[position + 1])
  const when = outcome.when ? `<p class="sp-when">${esc(outcome.when)}</p>` : ''
  const note = step.note ? `<p class="sp-note">${esc(step.note)}</p>` : ''
  const last = position === flow.steps.length - 1
  return `<li class="sp-step" id="step-${esc(flow.id)}-${position + 1}">${thumbHtml(context, capture, item)}<div class="sp-step-body"><p class="sp-where"><b>${position + 1}</b> ${esc(screen.name)} · ${esc(context.labels.states[capture.state])}</p><h4>${esc(item.name)}</h4>${when}<p><b>${esc(item.interaction.trigger)}</b> → ${esc(outcome.response)}</p>${note}<p class="sp-next">${nextLabel(context, outcome.to, last)}</p></div></li>${passHtml(context, outcome)}`
}

function flowHtml(context, flow) {
  const goal = flow.goal ? `<p>${esc(flow.goal)}</p>` : ''
  return `<article class="sp-flow" id="flow-${esc(flow.id)}"><header><p class="sp-eyebrow">${esc(flow.id)} <span class="sp-kind is-${esc(flow.kind)}">${esc(context.labels.kinds[flow.kind])}</span></p><h3>${esc(flow.name)}</h3>${goal}</header><ol class="sp-steps">${flow.steps.map((step, position) => stepHtml(context, flow, step, position)).join('')}</ol></article>`
}

function tableHtml(columns, rows) {
  const head = columns.map((column) => `<th>${esc(column)}</th>`).join('')
  const body = rows
    .map(({ id, cells }) => {
      const anchor = id ? ` id="${esc(id)}"` : ''
      const data = cells.map((value) => `<td>${esc(value)}</td>`).join('')
      return `<tr${anchor}>${data}</tr>`
    })
    .join('')
  return `<div class="sp-table"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`
}

function policiesHtml(context, spec) {
  const policies = list(spec.policies)
  if (policies.length === 0) return ''
  const { columns } = context.labels
  const rows = policies.map((policy) => ({ id: `policy-${policy.id}`, cells: [policy.id, policy.topic, policy.rule, policy.source] }))
  return `<section id="policies"><h2>${esc(context.labels.policies)}</h2>${tableHtml([columns.id, columns.topic, columns.rule, columns.source], rows)}</section>`
}

function decisionsHtml(context, spec) {
  const decisions = list(spec.decisions)
  if (decisions.length === 0) return ''
  const { columns, statuses } = context.labels
  const groups = Object.keys(statuses)
    .map((status) => ({ status, rows: decisions.filter((decision) => decision.status === status).map((decision) => ({ cells: [decision.topic, decision.detail, decision.source] })) }))
    .filter(({ rows }) => rows.length > 0)
    .map(({ status, rows }) => `<h3>${esc(statuses[status])}</h3>${tableHtml([columns.topic, columns.detail, columns.source], rows)}`)
  return `<section id="decisions"><h2>${esc(context.labels.decisions)}</h2>${groups.join('')}</section>`
}

const STYLE = `
/* Layout: one column of sections; each capture sits beside its numbered list, and flows run sideways as storyboards. */
:root{--bg:#f6f7f9;--surface:#fff;--ink:#1b2430;--muted:#5f6b7a;--line:#d5dae2;--accent:#1f5fbf;--accent-soft:#e9f0fb;--mark:#d93a2b;--on-mark:#fff;--mark-soft:rgba(217,58,43,.13);--warn:#9a5b00;--warn-soft:#fdf1dc;--ok:#1d7a4c;--ok-soft:#e3f4ea;
--font:system-ui,-apple-system,"Apple SD Gothic Neo","Noto Sans KR","Segoe UI",sans-serif}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){color-scheme:dark;--bg:#12161c;--surface:#1a2029;--ink:#e6eaf0;--muted:#9aa5b4;--line:#323b48;--accent:#7fb0f5;--accent-soft:#1d2a3f;--mark:#ff6b5c;--on-mark:#12161c;--mark-soft:rgba(255,107,92,.2);--warn:#f0b962;--warn-soft:#3a2d14;--ok:#6fd09b;--ok-soft:#16301f}}
:root[data-theme="dark"]{color-scheme:dark;--bg:#12161c;--surface:#1a2029;--ink:#e6eaf0;--muted:#9aa5b4;--line:#323b48;--accent:#7fb0f5;--accent-soft:#1d2a3f;--mark:#ff6b5c;--on-mark:#12161c;--mark-soft:rgba(255,107,92,.2);--warn:#f0b962;--warn-soft:#3a2d14;--ok:#6fd09b;--ok-soft:#16301f}
*{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:64px}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.65 var(--font)}
main{max-width:1480px;margin:0 auto;padding:28px 24px 80px;display:flex;flex-direction:column;gap:40px}
h1{margin:0;font-size:28px;line-height:1.25;text-wrap:balance}h2{margin:0 0 10px;font-size:22px;text-wrap:balance}h3{margin:0;font-size:16px}h4{margin:0 0 4px;font-size:14px}
p{margin:0}a{color:var(--accent)}a:focus-visible,.sp-item:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.sp-head{display:flex;flex-direction:column;gap:8px}.sp-head p{max-width:70ch;color:var(--muted)}.sp-meta{font-size:13px}
.sp-nav{position:sticky;top:0;z-index:5;display:flex;flex-wrap:wrap;gap:6px;padding:10px 0;background:var(--bg);border-bottom:1px solid var(--line)}
.sp-nav a{padding:4px 11px;border:1px solid var(--line);border-radius:999px;background:var(--surface);color:var(--ink);font-size:13px;text-decoration:none}.sp-nav a:hover{border-color:var(--accent);color:var(--accent)}
.sp-eyebrow{font-size:12.5px;font-weight:700;color:var(--accent);letter-spacing:.02em}
.sp-flows{display:flex;flex-direction:column;gap:22px}
.sp-flow{display:flex;flex-direction:column;gap:14px;min-width:0;padding:20px;background:var(--surface);border:1px solid var(--line);border-radius:14px}
.sp-flow header{display:flex;flex-direction:column;gap:2px}.sp-flow header p:last-child{color:var(--muted);font-size:14px}
.sp-kind,.sp-state{display:inline-block;padding:0 7px;border-radius:4px;font-size:11.5px;font-weight:700;line-height:20px;text-decoration:none;background:var(--accent-soft);color:var(--accent)}
.sp-kind.is-error,.sp-state.is-error{background:var(--mark-soft);color:var(--mark)}.sp-kind.is-alternative,.sp-state.is-empty,.sp-state.is-loading,.sp-state.is-partial{background:var(--warn-soft);color:var(--warn)}.sp-state.is-success{background:var(--ok-soft);color:var(--ok)}
.sp-steps{display:flex;gap:34px;margin:0;padding:4px 2px 10px;list-style:none;overflow-x:auto;scroll-snap-type:x proximity}
.sp-step{position:relative;flex:none;width:200px;display:flex;flex-direction:column;gap:8px;scroll-snap-align:start}
.sp-step:not(:last-child)::after{content:"→";position:absolute;right:-26px;top:120px;color:var(--muted);font-size:18px}
.sp-pass{position:relative;flex:none;width:132px;display:flex;flex-direction:column;gap:6px;padding-top:28px;font-size:12px;line-height:1.5;color:var(--muted)}
.sp-pass:not(:last-child)::after{content:"→";position:absolute;right:-26px;top:120px;color:var(--muted);font-size:18px}
.sp-pass .sp-thumb{padding:8px;border-style:dashed}.sp-pass p+.sp-thumb{margin-top:8px}
.sp-thumb{position:relative;display:block;padding:12px;overflow:hidden;border:1px solid var(--line);border-radius:12px;background:#fff}
.sp-canvas{position:relative;display:block}.sp-canvas img{display:block;width:100%;height:auto}
.sp-step-body{display:flex;flex-direction:column;gap:3px;font-size:13px;line-height:1.5}.sp-where{color:var(--muted);font-size:12px}.sp-where b{color:var(--ink)}
.sp-next,.sp-to{color:var(--muted);font-size:12px}.sp-note{color:var(--muted)}
.sp-step:target .sp-thumb,.sp-item:target{box-shadow:0 0 0 3px var(--mark-soft);border-color:var(--mark)}
.sp-no{display:inline-flex;align-items:center;justify-content:center;flex:none;width:22px;height:22px;border-radius:50%;background:var(--mark);color:var(--on-mark);font-size:12px;font-weight:700;font-variant-numeric:tabular-nums}
.sp-box,.sp-mark{position:absolute;border:2px solid var(--mark);border-radius:3px;transition:background .12s,box-shadow .12s}
.sp-box .sp-no,.sp-mark .sp-no{position:absolute;left:-11px;top:-11px;width:20px;height:20px;font-size:11px}
.sp-box:hover,.sp-box.is-on,.sp-mark{background:var(--mark-soft);box-shadow:0 0 0 3px var(--mark-soft)}
.sp-screen{display:flex;flex-direction:column;gap:12px}.sp-screen h2{margin:0}
.sp-overview{padding:12px 16px;background:var(--surface);border:1px solid var(--line);border-radius:8px}.sp-overview h3{font-size:13px;color:var(--muted)}.sp-overview p{max-width:80ch}
.sp-coverage{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;font-size:12.5px;color:var(--muted)}.sp-waived b{color:var(--ink)}
.sp-shot{display:grid;grid-template-columns:minmax(0,1fr) 420px;gap:24px;align-items:start;margin-bottom:20px;scroll-margin-top:64px}
.sp-shot.is-narrow{grid-template-columns:minmax(240px,340px) minmax(0,1fr)}
.sp-fig{margin:0;position:sticky;top:64px}.sp-frame{padding:12px;border:1px solid var(--line);border-radius:14px;overflow:hidden;background:#fff}
.is-narrow .sp-frame{max-height:calc(100vh - 130px);overflow-y:auto;overscroll-behavior:contain}
.sp-fig figcaption{margin-top:8px;font-size:12.5px;color:var(--muted)}
.sp-items{margin:0;padding:0;list-style:none;border:1px solid var(--line);border-radius:12px;background:var(--surface);overflow:hidden}
.sp-item{display:grid;grid-template-columns:24px minmax(0,1fr);gap:8px;padding:10px 12px;border-top:1px solid var(--line);scroll-margin-top:72px}.sp-item:first-child{border-top:0}
.sp-item:hover,.sp-item.is-on{background:var(--mark-soft)}
.sp-item p{display:grid;grid-template-columns:64px minmax(0,1fr);gap:6px;margin-top:4px;font-size:13px;line-height:1.6}
.sp-tag{height:20px;border-radius:4px;font-size:11px;font-weight:700;line-height:20px;text-align:center;background:var(--accent-soft);color:var(--accent)}
.sp-tag.is-i{background:var(--mark-soft);color:var(--mark)}.sp-tag.is-a{background:var(--warn-soft);color:var(--warn)}.sp-when{color:var(--warn);font-weight:700}.sp-tag.is-p{background:var(--line);color:var(--ink)}
.sp-in{color:var(--muted)}.sp-in>span:first-child{font-size:11px;line-height:20px}
.sp-table{overflow-x:auto;border:1px solid var(--line);border-radius:6px;background:var(--surface)}
table{width:100%;border-collapse:collapse;font-size:13.5px}th,td{padding:8px 12px;border-top:1px solid var(--line);text-align:left;vertical-align:top}thead th{border-top:0;color:var(--muted);font-size:12px}
tr:target td{background:var(--mark-soft)}#decisions h3{margin:14px 0 8px}
@media (max-width:1000px){.sp-shot,.sp-shot.is-narrow{grid-template-columns:minmax(0,1fr)}.sp-fig{position:static}.is-narrow .sp-fig{max-width:360px}.is-narrow .sp-frame{max-height:none}}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}.sp-box,.sp-mark{transition:none}}
@media print{.sp-nav{position:static}.sp-fig{position:static}.is-narrow .sp-frame{max-height:none;overflow:visible}.sp-shot,.sp-flow{break-inside:avoid}.sp-steps{flex-wrap:wrap;overflow:visible}}
`

// Links an item and its box in both directions, for the pointer and for keyboard focus alike.
const SCRIPT = `
(() => {
  const pair = (id) => document.querySelectorAll('[data-box="' + CSS.escape(id) + '"],[data-item="' + CSS.escape(id) + '"]')
  const clear = () => document.querySelectorAll('.is-on').forEach((element) => element.classList.remove('is-on'))
  const show = (event) => {
    const source = event.target.closest('[data-box],[data-item]')
    clear()
    if (!source) return
    pair(source.dataset.box || source.dataset.item).forEach((element) => element.classList.add('is-on'))
    if (!source.dataset.item) return
    const box = document.querySelector('[data-box="' + CSS.escape(source.dataset.item) + '"]')
    const frame = box && box.closest('.sp-frame')
    if (!frame || frame.scrollHeight <= frame.clientHeight) return
    const hidden = box.offsetTop < frame.scrollTop || box.offsetTop + box.offsetHeight > frame.scrollTop + frame.clientHeight
    if (hidden) frame.scrollTo({ top: Math.max(0, box.offsetTop - 40) })
  }
  document.addEventListener('mouseover', show)
  document.addEventListener('focusin', show)
})()
`

/**
 * One self-contained page for a valid plan. `imageSource` maps a capture's image path to the `src`
 * the page should use; pass one that returns data URIs to get a single file.
 */
export function renderHtml(spec, { imageSource = (image) => image } = {}) {
  const labels = labelsFor(spec)
  const context = { labels, imageSource, index: indexSpec(spec), steps: stepsByItem(spec) }
  const flows = list(spec.flows)
  const nav = [
    flows.length > 0 ? `<a href="#flows">${esc(labels.flows)}</a>` : '',
    ...spec.screens.map((screen) => `<a href="#screen-${esc(screen.id)}">${esc(screen.id)} ${esc(screen.name)}</a>`),
    list(spec.policies).length > 0 ? `<a href="#policies">${esc(labels.policies)}</a>` : '',
    list(spec.decisions).length > 0 ? `<a href="#decisions">${esc(labels.decisions)}</a>` : '',
  ].join('')
  const summary = spec.summary ? `<p>${esc(spec.summary)}</p>` : ''
  const updated = spec.updated ? `<p class="sp-meta">${esc(labels.updated)} ${esc(spec.updated)}</p>` : ''
  const flowSection = flows.length > 0 ? `<section id="flows"><h2>${esc(labels.flows)}</h2><div class="sp-flows">${flows.map((flow) => flowHtml(context, flow)).join('')}</div></section>` : ''
  return `<!DOCTYPE html>
<html lang="${esc(spec.lang ?? 'en')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(spec.title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<header class="sp-head"><h1>${esc(spec.title)}</h1>${summary}${updated}</header>
<nav class="sp-nav" aria-label="${esc(labels.screens)}">${nav}</nav>
${flowSection}
${spec.screens.map((screen) => screenHtml(context, screen)).join('\n')}
${policiesHtml(context, spec)}
${decisionsHtml(context, spec)}
</main>
<script>${SCRIPT}</script>
</body>
</html>
`
}

// Markdown passes raw HTML through, so a plan's text is kept from opening a tag.
const md = (value) => String(value ?? '').replace(/</g, '&lt;')
const cell = (value) =>
  md(value)
    .replace(/\|/g, '\\|')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ')

function interactionText(interaction) {
  if (!interaction) return ''
  const texts = outcomes(interaction).map(({ when, response, to }) => [when, response, to].filter(Boolean).join(' → '))
  return `${interaction.trigger} → ${texts.join(' / ')}`
}

function captureMarkdown(labels, capture) {
  const { columns } = labels
  const header = [columns.number, columns.area, labels.function, labels.interaction, labels.policy]
  const rows = capture.items.map((item) => [item.n, item.name, item.function, interactionText(item.interaction), [item.policy, ...list(item.refs)].filter(Boolean).join(' ')])
  const lines = [header, header.map(() => '---'), ...rows].map((row) => `| ${row.map(cell).join(' | ')} |`)
  return [`### ${capture.id} (${labels.states[capture.state]})`, cell(capture.caption), ...lines].join('\n')
}

/** Steps show the same outcome the page shows: the one that lands on the next step. */
function flowMarkdown(context, flow) {
  const steps = flow.steps.map((step, position) => {
    const current = located(context, step)
    const outcome = shownOutcome(context, current, flow.steps[position + 1])
    const when = outcome.when ? `[${cell(outcome.when)}] ` : ''
    const note = step.note ? ` (${cell(step.note)})` : ''
    const { loading, error } = waypoints(context.index, outcome)
    const passed = [loading && `${context.labels.whileLoading}: ${loading.id}.`, error && `${context.labels.onFailure}: ${error.id}.`].filter(Boolean)
    const pass = passed.length > 0 ? `\n   - ${passed.join(' ')}` : ''
    return `${position + 1}. ${cell(current.screen.name)} / ${cell(current.item.name)}: ${when}${cell(current.item.interaction.trigger)} → ${cell(outcome.response)}${note}${pass}`
  })
  return [`### ${flow.id}. ${cell(flow.name)} (${context.labels.kinds[flow.kind]})`, cell(flow.goal), ...steps].join('\n')
}

function screenMarkdown(labels, screen) {
  const waived = Object.entries(screen.notApplicable ?? {}).map(([state, reason]) => `- ${labels.states[state] ?? cell(state)} ${labels.notApplicable}: ${cell(reason)}`)
  return [[`## ${screen.id}. ${cell(screen.name)}`, cell(screen.overview), ...waived].join('\n'), ...screen.captures.map((capture) => captureMarkdown(labels, capture))]
}

/** The same plan as plain Markdown, for a repository or a tracker that will not open the page. */
export function renderMarkdown(spec) {
  const labels = labelsFor(spec)
  const context = { labels, index: indexSpec(spec) }
  const source = (value) => (value ? ` (${cell(value)})` : '')
  const policies = list(spec.policies).map((policy) => `- **${policy.id}** ${[cell(policy.topic), cell(policy.rule)].filter(Boolean).join(': ')}${source(policy.source)}`)
  const decisions = list(spec.decisions).map((decision) => `- [${labels.statuses[decision.status]}] **${cell(decision.topic)}** ${cell(decision.detail)}${source(decision.source)}`)
  const blocks = [
    `# ${cell(spec.title)}`,
    cell(spec.summary),
    list(spec.flows).length > 0 ? `## ${labels.flows}` : '',
    ...list(spec.flows).map((flow) => flowMarkdown(context, flow)),
    ...spec.screens.flatMap((screen) => screenMarkdown(labels, screen)),
    ...(policies.length > 0 ? [`## ${labels.policies}`, policies.join('\n')] : []),
    ...(decisions.length > 0 ? [`## ${labels.decisions}`, decisions.join('\n')] : []),
  ]
  return `${blocks.filter(Boolean).join('\n\n')}\n`
}
