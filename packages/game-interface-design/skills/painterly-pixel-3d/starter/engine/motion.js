// Where a figure stands at a given second. No renderer in here: the contact audit runs the same code in Node.
export const WALK = 0.8 // metres per second

export function pathLength(path) {
  return path.slice(1).reduce((sum, q, i) => sum + Math.hypot(q[0] - path[i][0], q[1] - path[i][1]), 0)
}

// Seconds until the figure is back where it began.
export function period(actor) {
  return ((actor.loop === 'bounce' ? 2 : 1) * actor.len) / (actor.speed ?? WALK)
}

// Metres along the path, and the half turn of the way back. Without 'bounce' the walk starts over at the first point.
function progress(actor, t) {
  const walked = (actor.start ?? 0) + t * (actor.speed ?? WALK)
  if (actor.loop !== 'bounce') return [walked % actor.len, 0]
  const lap = walked % (2 * actor.len)
  return lap > actor.len ? [2 * actor.len - lap, Math.PI] : [lap, 0]
}

export function place(actor, t) {
  const { path } = actor
  if (!path) return { x: actor.pos[0], z: actor.pos[1], yaw: actor.yaw }
  let [rest, turn] = progress(actor, t)
  let i = 1
  let length = pathLength(path.slice(0, 2))
  while (rest > length && i < path.length - 1) {
    rest -= length
    i += 1
    length = pathLength(path.slice(i - 1, i + 1))
  }
  const [p, q] = [path[i - 1], path[i]]
  return {
    x: p[0] + ((q[0] - p[0]) * rest) / length,
    z: p[1] + ((q[1] - p[1]) * rest) / length,
    yaw: turn + Math.atan2(q[0] - p[0], q[1] - p[1]),
  }
}
