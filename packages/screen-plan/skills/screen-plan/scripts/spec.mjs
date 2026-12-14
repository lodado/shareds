export const STATES = ['default', 'empty', 'loading', 'error', 'partial', 'success', 'overlay']
export const REQUIRED_STATES = ['empty', 'loading', 'error']
export const FLOW_KINDS = ['main', 'alternative', 'error']
export const DECISION_STATUSES = ['open', 'later', 'confirmed']

const isText = (value) => typeof value === 'string' && value.trim() !== ''
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
const list = (value) => (Array.isArray(value) ? value : [])

const withId = (values) => list(values).filter((value) => isObject(value) && isText(value.id))

/** First entry wins, so a repeated id keeps pointing at the one the page shows first. */
function byId(values, entry = (value) => value) {
  const map = new Map()
  for (const value of values) {
    if (!map.has(value.id)) map.set(value.id, entry(value))
  }
  return map
}

/** Look up tables for a spec: screens by id, and captures by id with the screen that owns them. */
export function indexSpec(spec) {
  const screens = list(spec?.screens).filter(isObject)
  const captures = screens.flatMap((screen) => withId(screen.captures).map((capture) => ({ id: capture.id, capture, screen })))
  return {
    screens: byId(withId(screens)),
    captures: byId(captures, ({ capture, screen }) => ({ capture, screen })),
    policies: byId(withId(spec?.policies)),
  }
}

/** Where an interaction's `to` leads: a screen, or one capture of a screen. Returns null when it names neither. */
export function resolveTarget(index, to) {
  if (index.captures.has(to)) return index.captures.get(to)
  if (index.screens.has(to)) return { screen: index.screens.get(to), capture: null }
  return null
}

/** What an interaction can lead to: its usual result first, then each alternative with its `when`. */
export function outcomes(interaction) {
  return [{ response: interaction.response, to: interaction.to }, ...list(interaction.alternatives).filter(isObject)]
}

/** Whether an outcome on `from` lands on `next`: a named target, or the same screen when it names none. */
export function leadsTo(index, outcome, from, next) {
  if (outcome.to === undefined) return next.screen === from.screen
  const target = resolveTarget(index, outcome.to)
  if (!target) return false
  return target.capture ? next.capture === target.capture : next.screen === target.screen
}

function checkOutcomes(interaction, path, index, report) {
  for (const alternative of list(interaction.alternatives)) {
    if (!isObject(alternative) || !isText(alternative.when) || !isText(alternative.response)) {
      report('incomplete_interaction', path, 'An alternative needs both a when and a response.')
    }
  }
  for (const { to } of outcomes(interaction)) {
    if (to !== undefined && !resolveTarget(index, to)) report('unknown_target', path, `interaction target "${to}" is not a screen id or a capture id.`)
  }
}

function boxInRange(box) {
  if (!isObject(box)) return false
  const { x, y, w, h } = box
  if (![x, y, w, h].every((value) => typeof value === 'number' && Number.isFinite(value))) return false
  // Sums are rounded so that 80 + 20.000000001 from float noise still counts as the edge.
  const fits = (start, size) => start >= 0 && size > 0 && Math.round((start + size) * 100) / 100 <= 100
  return fits(x, w) && fits(y, h)
}

function checkItem(item, path, index, report) {
  if (!isText(item.name)) report('missing_name', path, 'An item needs a name.')
  if (!boxInRange(item.box)) report('box_out_of_range', path, 'box needs x, y, w, h as percentages inside the image (w and h above 0).')
  const { interaction } = item
  if (!isText(item.function) && !isObject(interaction)) report('item_without_description', path, 'An item needs a function, an interaction, or both.')
  const complete = isObject(interaction) && isText(interaction.trigger) && isText(interaction.response)
  if (interaction !== undefined && !complete) report('incomplete_interaction', path, 'An interaction needs both a trigger and a response.')
  if (complete) checkOutcomes(interaction, path, index, report)
  for (const ref of list(item.refs)) {
    if (!index.policies.has(ref)) report('unknown_policy', path, `refs names "${ref}", which is not a policy id.`)
  }
}

function checkItems(items, path, index, report) {
  const seen = new Set()
  let repeated = false
  items.forEach((item, position) => {
    const itemPath = `${path}.items[${position}]`
    if (!isObject(item) || !Number.isInteger(item.n) || item.n < 1) return report('invalid_number', itemPath, 'An item needs a whole number n, starting at 1.')
    if (seen.has(item.n)) {
      repeated = true
      report('duplicate_number', itemPath, `Number ${item.n} is used twice in this capture.`)
    }
    seen.add(item.n)
    return checkItem(item, itemPath, index, report)
  })
  if (!repeated && [...seen].some((n) => n > seen.size)) report('number_gap', path, `Item numbers must run from 1 to ${seen.size} with no gap.`)
}

function checkCapture(capture, path, index, ids, report) {
  if (!isText(capture.id)) report('missing_id', path, 'A capture needs an id.')
  else if (ids.has(capture.id)) report('duplicate_id', path, `Id "${capture.id}" is already used by a screen or a capture.`)
  else ids.add(capture.id)
  if (!STATES.includes(capture.state)) report('invalid_state', path, `state must be one of: ${STATES.join(', ')}.`)
  if (!isText(capture.image)) report('missing_image', path, 'A capture needs an image path.')
  if (!(capture.width > 0 && capture.height > 0)) report('invalid_size', path, 'width and height must be the image size in pixels.')
  if (!Array.isArray(capture.items)) return report('invalid_items', path, 'items must be a list.')
  return checkItems(capture.items, path, index, report)
}

function checkScreens(spec, index, report, warn) {
  const ids = new Set()
  spec.screens.forEach((screen, position) => {
    const path = `screens[${position}]`
    if (!isObject(screen)) return report('invalid_screen', path, 'A screen must be an object.')
    if (!isText(screen.id)) report('missing_id', path, 'A screen needs an id.')
    else if (ids.has(screen.id)) report('duplicate_id', path, `Id "${screen.id}" is already used by a screen or a capture.`)
    else ids.add(screen.id)
    if (!isText(screen.name)) report('missing_name', path, 'A screen needs a name.')
    const captures = list(screen.captures).filter(isObject)
    if (captures.length === 0) return report('no_captures', path, 'A screen needs at least one capture.')
    captures.forEach((capture, capturePosition) => checkCapture(capture, `${path}.captures[${capturePosition}]`, index, ids, report))
    for (const state of REQUIRED_STATES) {
      const covered = captures.some((capture) => capture.state === state) || isText(screen.notApplicable?.[state])
      if (!covered) warn('missing_state', path, `No "${state}" capture. Add one, or give the reason under notApplicable.${state}.`)
    }
    return undefined
  })
}

function checkPolicies(spec, report) {
  const ids = new Set()
  list(spec.policies).forEach((policy, position) => {
    const path = `policies[${position}]`
    if (!isObject(policy) || !isText(policy.id) || !isText(policy.rule)) return report('invalid_policy', path, 'A policy needs an id and a rule.')
    if (ids.has(policy.id)) report('duplicate_id', path, `Policy id "${policy.id}" is used twice.`)
    ids.add(policy.id)
    if (!isText(policy.source)) report('policy_without_source', path, 'A policy needs a source: who decided it, where, or when.')
    return undefined
  })
}

function checkDecisions(spec, report) {
  list(spec.decisions).forEach((decision, position) => {
    const path = `decisions[${position}]`
    if (!isObject(decision) || !DECISION_STATUSES.includes(decision.status) || !isText(decision.topic)) {
      return report('invalid_decision', path, `A decision needs a topic and a status: ${DECISION_STATUSES.join(', ')}.`)
    }
    if (decision.status === 'confirmed' && !isText(decision.source)) report('decision_without_source', path, 'A confirmed decision needs a source.')
    return undefined
  })
}

/** The step's capture, screen and item, or null after reporting which part is missing. */
function resolveStep(step, path, index, report) {
  const found = isObject(step) ? index.captures.get(step.capture) : undefined
  if (!found) {
    report('unknown_capture', path, `Step capture "${step?.capture}" is not a capture id.`)
    return null
  }
  const item = list(found.capture.items).find((candidate) => isObject(candidate) && candidate.n === step.item)
  if (!item) {
    report('unknown_item', path, `Capture "${step.capture}" has no item ${step.item}.`)
    return null
  }
  if (!isObject(item.interaction)) {
    report('step_without_interaction', path, 'A flow step must point at an item that has an interaction.')
    return null
  }
  return { ...found, item }
}

const follows = (previous, next, index) => outcomes(previous.item.interaction).some((outcome) => leadsTo(index, outcome, previous, next))

function checkFlows(spec, index, report, warn) {
  const flows = list(spec.flows)
  const visited = new Set()
  const ids = new Set()
  flows.forEach((flow, position) => {
    const path = `flows[${position}]`
    if (!isObject(flow) || !isText(flow.id) || !isText(flow.name) || !FLOW_KINDS.includes(flow.kind)) {
      return report('invalid_flow', path, `A flow needs an id, a name and a kind: ${FLOW_KINDS.join(', ')}.`)
    }
    if (ids.has(flow.id)) report('duplicate_id', path, `Flow id "${flow.id}" is used twice.`)
    ids.add(flow.id)
    const steps = list(flow.steps)
    if (steps.length === 0) return report('empty_flow', path, 'A flow needs at least one step.')
    let previous = null
    steps.forEach((step, stepPosition) => {
      const stepPath = `${path}.steps[${stepPosition}]`
      const current = resolveStep(step, stepPath, index, report)
      if (current) visited.add(current.screen)
      if (previous && current && !follows(previous, current, index)) {
        report('broken_flow', stepPath, 'This step is not where the previous step leads. Give that item a target or an alternative that lands here, or move the step.')
      }
      previous = current
    })
    return undefined
  })
  if (flows.length === 0) return warn('no_flows', 'flows', 'No flow is written. Add at least the main path through the screens.')
  for (const [id, screen] of index.screens) {
    if (!visited.has(screen)) warn('unvisited_screen', 'flows', `No flow passes through screen "${id}".`)
  }
  if (!flows.some((flow) => flow?.kind === 'error')) warn('no_error_flow', 'flows', 'No flow of kind "error". Write what happens when the main path fails.')
  return undefined
}

/**
 * Check a screen plan. Errors make the plan wrong (a number with no box, a step that leads nowhere);
 * warnings mark coverage the author should either add or waive.
 */
export function validateSpec(spec) {
  const errors = []
  const warnings = []
  const collect = (target) => (code, path, message) => {
    target.push({ code, path, message })
  }
  const report = collect(errors)
  if (!isObject(spec)) {
    report('invalid_spec', '', 'The plan must be a JSON object.')
    return { errors, warnings }
  }
  if (!isText(spec.title)) report('missing_title', 'title', 'The plan needs a title.')
  if (list(spec.screens).length === 0) {
    report('no_screens', 'screens', 'The plan needs at least one screen.')
    return { errors, warnings }
  }
  const index = indexSpec(spec)
  checkPolicies(spec, report)
  checkScreens(spec, index, report, collect(warnings))
  checkFlows(spec, index, report, collect(warnings))
  checkDecisions(spec, report)
  return { errors, warnings }
}
