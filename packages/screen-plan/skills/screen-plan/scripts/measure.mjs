/**
 * Runs inside the page that is being captured, so it may use nothing from this module: `snippet`
 * ships its source text. `frameSelector` names the element the screenshot covers; every box comes
 * back as a percentage of that element, which is what a plan's `box` holds.
 */
export function measureBoxes(selectors, frameSelector, page) {
  const round = (value) => Math.round(value * 100) / 100
  const frame = page.querySelector(frameSelector).getBoundingClientRect()
  const boxes = {}
  const missing = []
  for (const selector of selectors) {
    const element = page.querySelector(selector)
    if (element) {
      const rect = element.getBoundingClientRect()
      boxes[selector] = {
        x: round(((rect.left - frame.left) / frame.width) * 100),
        y: round(((rect.top - frame.top) / frame.height) * 100),
        w: round((rect.width / frame.width) * 100),
        h: round((rect.height / frame.height) * 100),
      }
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
