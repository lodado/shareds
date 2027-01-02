// A misspelt name has to stop the build: otherwise nothing is drawn and nobody notices.
export function lookUp(table, name, what) {
  if (Object.hasOwn(table, name)) return table[name]
  throw new Error(`Unknown ${what} "${name}". Known: ${Object.keys(table).join(', ')}`)
}

export function onlyKnown(given, known, what) {
  const unknown = Object.keys(given).filter((key) => !known.includes(key))
  if (unknown.length > 0) throw new Error(`Unknown ${what} "${unknown.join('", "')}". Known: ${known.join(', ')}`)
}
