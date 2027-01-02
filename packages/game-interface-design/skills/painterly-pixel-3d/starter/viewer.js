// Shows one scene at twelve frames a second. Open /?scene=<file name in scenes/>, drag the picture to turn the view.
// The engine and the scene are imported when everything else is ready, so a broken scene still says what is wrong.
import { notScene, SCENE_NAME } from './engine/check.js'
import { fitPicture } from './engine/fit.js'

const STEP = 1 / 12 // seconds
const LIMIT = 30 // degrees to either side
const SWEEP = 75 // degrees for a drag across the whole picture
const RETRIES = 3 // in a row, after the browser took the WebGL context away
const MINUTE = 60_000 // milliseconds of peace after which the count starts again

const main = document.querySelector('main')
const box = document.querySelector('.stage')
const note = document.querySelector('.note')
const layers = document.querySelector('.layers')
const angle = document.querySelector('.turn input')
const degrees = document.querySelector('.degrees')
const play = document.querySelector('.play')
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const scene = new URLSearchParams(location.search).get('scene') ?? 'rainy-alley'
const state = {
  view: null,
  clock: 3,
  turn: 0,
  layer: 0,
  size: null, // { width, height, scale } from fitPicture
  playing: !calm.matches,
  chosen: false, // the visitor has used the play button, so the system setting no longer decides
  dirty: true,
  last: 0,
  raf: 0,
  lost: 0,
  lostAt: -MINUTE,
}

// ---- size -------------------------------------------------------------------
function fit() {
  const ratio = window.devicePixelRatio || 1
  state.size = fitPicture(main.clientWidth, ratio)
  state.dirty = true
  const { width, height, scale } = state.size
  box.style.width = `${(width * scale) / ratio}px`
  box.style.height = `${(height * scale) / ratio}px`
  wake()
}

// Fires when the window moves to another display or the page is zoomed, then watches the new ratio.
function watchRatio() {
  const now = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
  const changed = () => {
    fit()
    watchRatio()
  }
  now.addEventListener('change', changed, { once: true })
}

// ---- drawing ----------------------------------------------------------------
function tick(now) {
  state.raf = 0
  if (!state.view) return
  const due = state.playing && now - state.last >= STEP * 1000 - 3
  if (due) {
    state.clock += STEP
    state.last = now
  }
  if (due || state.dirty) {
    state.dirty = false
    const { width, height } = state.size
    try {
      state.view.render(state.clock, { turn: state.turn, view: state.layer, w: width, h: height })
    } catch (error) {
      fail(error) // from the scene's own update() or fx()
    }
  }
  if (state.playing) wake()
}

function wake() {
  if (!state.raf && state.view && !document.hidden) state.raf = requestAnimationFrame(tick)
}

function enable(on, text) {
  ;[layers, angle, play].forEach((control) => (control.disabled = !on))
  note.textContent = text
  main.dataset.state = on ? 'drawn' : 'failed'
}

// Where the scene cannot run, its saved frame stands in, if there is one.
function still() {
  const picture = new Image()
  picture.addEventListener('error', () => picture.remove())
  picture.alt = main.querySelector('h1').textContent
  picture.src = `./scenes/${scene}.png`
  return picture
}

function stop(text) {
  cancelAnimationFrame(state.raf)
  state.raf = 0
  state.view = null
  box.replaceChildren(...(SCENE_NAME.test(scene) ? [still()] : []))
  enable(false, text)
}

function fail(error) {
  console.error(error)
  stop(error.message)
}

async function start() {
  if (!SCENE_NAME.test(scene)) throw new Error(notScene(scene))
  const [{ createEngine, View }, { default: recipe }] = await Promise.all([
    import('./engine/renderer.js'),
    import(`./scenes/${scene}.js`),
  ])
  const title = recipe.title ?? scene
  document.title = title
  main.querySelector('h1').textContent = title
  if (!document.createElement('canvas').getContext('webgl2')) throw new Error('This browser has no WebGL 2')
  const engine = await createEngine()
  engine.canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault()
    state.lost = event.timeStamp - state.lostAt < MINUTE ? state.lost + 1 : 1
    state.lostAt = event.timeStamp
    const again = state.lost <= RETRIES
    stop(`The graphics context was lost. ${again ? 'Starting again.' : 'Reload the page to try again.'}`)
    if (again) setTimeout(run, 1000 * state.lost)
  })
  state.view = new View(engine, recipe)
  engine.canvas.setAttribute('role', 'img')
  engine.canvas.setAttribute('aria-label', title)
  box.replaceChildren(engine.canvas)
  enable(true, '')
  fit()
}

function run() {
  start().catch(fail)
}

// ---- input ------------------------------------------------------------------
function turnTo(value) {
  state.turn = Math.max(-LIMIT, Math.min(LIMIT, value))
  const shown = Math.round(state.turn)
  angle.value = shown
  degrees.textContent = `${shown}°`
  angle.setAttribute('aria-valuetext', degrees.textContent)
  state.dirty = true
  wake()
}

let grab = null
box.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !event.isPrimary || !state.view) return // a second finger does not turn it
  grab = { x: event.clientX, turn: state.turn }
  box.setPointerCapture(event.pointerId)
})
box.addEventListener('pointermove', (event) => {
  if (grab && event.isPrimary) turnTo(grab.turn - ((event.clientX - grab.x) / box.clientWidth) * SWEEP)
})
const release = (event) => {
  if (!event.isPrimary) return
  if (grab && Math.abs(state.turn) < 2) turnTo(0) // let go near the middle, and the view is straight again
  grab = null
}
box.addEventListener('pointerup', release)
box.addEventListener('pointercancel', release)
angle.addEventListener('input', () => turnTo(angle.valueAsNumber))

layers.addEventListener('change', (event) => {
  state.layer = Number(event.target.value)
  state.dirty = true
  wake()
})

function setPlaying(on) {
  state.playing = on
  play.textContent = on ? 'Pause' : 'Play'
  wake()
}
play.addEventListener('click', () => {
  state.chosen = true
  setPlaying(!state.playing)
})
calm.addEventListener('change', () => {
  if (!state.chosen) setPlaying(!calm.matches)
})
document.addEventListener('visibilitychange', wake)

setPlaying(state.playing)
new ResizeObserver(fit).observe(document.querySelector('.bar')) // as wide as main, but not resized by the picture
watchRatio()
run()
