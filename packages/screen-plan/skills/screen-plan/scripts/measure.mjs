/**
 * Runs inside the page that is being captured, so it may use nothing from this module: `snippet`
 * ships its source text. `frameSelector` names the element the screenshot covers; every box comes
 * back as a percentage of that element, which is what a plan's `box` holds. A selector that matches
 * nothing, or nothing with a size, is listed under `missing`; so is the frame, and then no box is measured.
 */
export function measureBoxes(selectors, frameSelector, page) {
  const round = (value) => Math.round(value * 100) / 100
  const frameElement = page.querySelector(frameSelector)
  if (!frameElement) return { boxes: {}, missing: [frameSelector] }
  const frame = frameElement.getBoundingClientRect()
  const boxes = {}
  const missing = []
  for (const selector of selectors) {
    const rect = page.querySelector(selector)?.getBoundingClientRect()
    // An element with no size (not rendered, or display: none) has nothing to frame.
    if (rect && rect.width > 0 && rect.height > 0) {
      const x = round(((rect.left - frame.left) / frame.width) * 100)
      const y = round(((rect.top - frame.top) / frame.height) * 100)
      // Width and height are capped at what is left of the frame: rounding x and w apart could otherwise sum past 100.
      boxes[selector] = { x, y, w: Math.min(round((rect.width / frame.width) * 100), round(100 - x)), h: Math.min(round((rect.height / frame.height) * 100), round(100 - y)) }
    } else {
      missing.push(selector)
    }
  }
  return { boxes, missing }
}

/** An expression to evaluate in the page (a browser tool's evaluate call, or the console). */
export function snippet(selectors, frameSelector) {
  return `(${measureBoxes.toString()})(${JSON.stringify(selectors)}, ${JSON.stringify(frameSelector)}, document)`
}
