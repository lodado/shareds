// The name of a scene becomes part of an import, a file name and an address: a plain word, nothing else.
export const SCENE_NAME = /^[\w-]+$/
export const notScene = (name) => `"${name}" cannot name a scene: use letters, digits, - and _`

// A misspelt name has to stop the build: otherwise nothing is drawn and nobody notices.
export function lookUp(table, name, what) {
  if (Object.hasOwn(table, name)) return table[name]
  throw new Error(`Unknown ${what} "${name}". Known: ${Object.keys(table).join(', ')}`)
}

// texts: the keys that may hold text. Text or NaN anywhere else would count as zero or as the default, unnoticed.
export function onlyKnown(given, known, what, texts = known) {
  if (Object(given) !== given || Array.isArray(given))
    throw new Error(`${JSON.stringify(given)} stands where { ${what}: value } belongs`)
  const unknown = Object.keys(given).filter((key) => !known.includes(key))
  if (unknown.length > 0) throw new Error(`Unknown ${what} "${unknown.join('", "')}". Known: ${known.join(', ')}`)
  const wrong = Object.keys(given).find(
    (key) => Number.isNaN(given[key]) || (typeof given[key] === 'string' && !texts.includes(key)),
  )
  if (wrong) throw new Error(`The ${what} "${wrong}" takes a number, not ${JSON.stringify(given[wrong]) ?? 'NaN'}`)
}

// So does a number that is none, from an argument that was left out or two that changed places.
export function onlyNumbers(values, what) {
  if (!values.every(Number.isFinite)) throw new Error(`${what}: not a number in [${values.join(', ')}]`)
}

// A pane of glass or of light is opaque without its strength a, and gone with a corner too few.
export function checkPane(pane, what) {
  onlyKnown(pane, ['q', 'color', 'a'], `key of ${what}`, ['color'])
  if (pane.q?.length !== 4) throw new Error(`${what} needs q, four corners [x, y, z]`)
  onlyNumbers([pane.a, ...pane.q.flatMap(([x, y, z]) => [x, y, z])], `${what}, a and the corners q`)
}
