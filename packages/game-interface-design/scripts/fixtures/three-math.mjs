// Stands in for three.js, which this package does not install, in the tests of the painterly starter: the vectors and
// matrices that its skeleton is solved with, under the same names and with the same results. What only draws stays empty.
export class Vector3 {
  constructor(x = 0, y = 0, z = 0) {
    this.set(x, y, z)
  }

  set(x, y, z) {
    return Object.assign(this, { x, y, z })
  }

  clone() {
    return new Vector3(this.x, this.y, this.z)
  }

  dot(v) {
    return this.x * v.x + this.y * v.y + this.z * v.z
  }

  lengthSq() {
    return this.dot(this)
  }

  length() {
    return Math.sqrt(this.lengthSq())
  }

  addScaledVector(v, by) {
    return this.set(this.x + v.x * by, this.y + v.y * by, this.z + v.z * by)
  }

  add(v) {
    return this.addScaledVector(v, 1)
  }

  sub(v) {
    return this.addScaledVector(v, -1)
  }

  lerp(v, by) {
    return this.addScaledVector(v.clone().sub(this), by)
  }

  normalize() {
    return this.addScaledVector(this, 1 / (this.length() || 1) - 1)
  }

  cross(v) {
    return this.set(this.y * v.z - this.z * v.y, this.z * v.x - this.x * v.z, this.x * v.y - this.y * v.x)
  }

  applyAxisAngle(axis, angle) {
    const along = axis.clone().addScaledVector(axis, this.dot(axis) * (1 - Math.cos(angle)) - 1)
    const across = axis.clone().cross(this)
    return this.addScaledVector(this, Math.cos(angle) - 1)
      .addScaledVector(across, Math.sin(angle))
      .add(along)
  }

  applyMatrix4({ elements: e }) {
    const row = (i) => e[i] * this.x + e[i + 4] * this.y + e[i + 8] * this.z + e[i + 12]
    return this.set(row(0), row(1), row(2))
  }

  setFromMatrixPosition({ elements: e }) {
    return this.set(e[12], e[13], e[14])
  }
}

export class Euler extends Vector3 {}

export class Quaternion {
  // In the order YXZ, the only one in use.
  setFromEuler(angles) {
    const [a, b, c] = [angles.x, angles.y, angles.z].map((v) => Math.cos(v / 2))
    const [i, j, k] = [angles.x, angles.y, angles.z].map((v) => Math.sin(v / 2))
    const [x, y] = [i * b * c + a * j * k, a * j * c - i * b * k]
    return Object.assign(this, { x, y, z: a * b * k - i * j * c, w: a * b * c + i * j * k })
  }
}

// Four columns, one after the other. The last row is always 0 0 0 1.
export class Matrix4 {
  elements = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

  clone() {
    return Object.assign(new Matrix4(), { elements: [...this.elements] })
  }

  makeBasis(...columns) {
    this.elements = [...columns, new Vector3()].flatMap(({ x, y, z }, i) => [x, y, z, i === 3 ? 1 : 0])
    return this
  }

  setPosition({ x, y, z }) {
    this.elements.splice(12, 3, x, y, z)
    return this
  }

  compose(position, { x, y, z, w }, scale) {
    const turned = [
      new Vector3(1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)),
      new Vector3(2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)),
      new Vector3(2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)),
    ]
    const sizes = [scale.x, scale.y, scale.z]
    return this.makeBasis(...turned.map((axis, i) => axis.addScaledVector(axis, sizes[i] - 1))).setPosition(position)
  }

  invert() {
    const e = this.elements
    const [a, b, c] = [0, 4, 8].map((i) => new Vector3(e[i], e[i + 1], e[i + 2]))
    const volume = a.dot(b.clone().cross(c))
    const rows = [b.clone().cross(c), c.clone().cross(a), a.clone().cross(b)].map((v) =>
      v.addScaledVector(v, 1 / volume - 1),
    )
    const at = new Vector3().setFromMatrixPosition(this)
    const column = (axis) => new Vector3(...rows.map((v) => v[axis]))
    return this.makeBasis(column('x'), column('y'), column('z')).setPosition(
      new Vector3(...rows.map((v) => -v.dot(at))),
    )
  }

  multiplyMatrices({ elements: a }, { elements: b }) {
    const cell = (row, column) => [0, 1, 2, 3].reduce((sum, k) => sum + a[row + 4 * k] * b[k + 4 * column], 0)
    this.elements = Array.from({ length: 16 }, (_, i) => cell(i % 4, Math.floor(i / 4)))
    return this
  }
}

export class Vector2 {}
export class BufferGeometry {}
export class Float32BufferAttribute {}
export class IcosahedronGeometry {}
export const ShapeUtils = {}
