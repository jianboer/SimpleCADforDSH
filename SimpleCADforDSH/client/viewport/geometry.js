export function triangleArea(a, b, c) {
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z
  const acx = c.x - a.x, acy = c.y - a.y, acz = c.z - a.z
  const cx = aby * acz - abz * acy
  const cy = abz * acx - abx * acz
  const cz = abx * acy - aby * acx
  return 0.5 * Math.hypot(cx, cy, cz)
}

export function faceKeyFromTriangle(n, mid, scale) {
  const nx = Math.round(n.x * 50) / 50
  const ny = Math.round(n.y * 50) / 50
  const nz = Math.round(n.z * 50) / 50
  const d = -(n.x * mid.x + n.y * mid.y + n.z * mid.z) / Math.max(1e-6, scale)
  const dd = Math.round(d * 200) / 200
  return nx + ',' + ny + ',' + nz + '|' + dd
}

// Leave room for the toolbar around the model's bounding sphere.
export function fitDistance(diameter, verticalFov, aspect) {
  const halfAngle = Math.atan(Math.tan(verticalFov * Math.PI / 360) * Math.min(1, aspect))
  return 0.56 * diameter / Math.sin(halfAngle)
}
