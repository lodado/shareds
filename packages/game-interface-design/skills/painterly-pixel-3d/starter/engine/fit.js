// Size of the picture for a place on the page. It is always enlarged by a whole number of device pixels, or some of
// its pixels would come out wider than others. A narrow place shows less of the scene, not a smaller scene.
const HEIGHT = 360
const IDEAL = 640
const WIDEST = 704

// The smallest even change in width that keeps the CSS width whole. A browser that lays out in CSS pixels rounds a
// fractional one, and then one column of the picture comes out a device pixel wider.
function widthStep(scale, ratio) {
  for (let step = 2; step <= 42; step += 2) {
    const size = (step * scale) / ratio
    if (Math.abs(size - Math.round(size)) < 1e-3) return step
  }
  return 2
}

// room is in CSS pixels, ratio is devicePixelRatio. Show the result at width * scale / ratio CSS pixels.
export function fitPicture(room, ratio) {
  const pixels = Math.floor(room * ratio)
  const scale = Math.max(1, Math.round(pixels / IDEAL))
  const step = widthStep(scale, ratio)
  const width = Math.max(step, Math.floor(Math.min(WIDEST, pixels / scale) / step) * step)
  return { width, height: HEIGHT, scale }
}
