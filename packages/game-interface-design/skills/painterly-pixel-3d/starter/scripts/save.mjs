// Writes the pictures a page sends as data URLs into one folder and prints where each of them went.
import { Buffer } from 'node:buffer'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export function saveIn(folder) {
  mkdirSync(folder, { recursive: true })
  return (name, image) => {
    const file = path.join(folder, `${name}.png`)
    const bytes = Buffer.from(image.split(',')[1], 'base64')
    if (bytes.length === 0) throw new Error(`${file} came out empty: no browser draws that size`)
    writeFileSync(file, bytes)
    console.log(file)
    return file
  }
}
