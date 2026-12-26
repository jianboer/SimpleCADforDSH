// Screen-space edge picking helpers for the viewport.

export function pointToSegmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax
  const dy = by - ay
  if (dx === 0 && dy === 0) return Math.hypot(px - ax, py - ay)
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

// Return the nearest edge id whose projected polyline is within maxDistance px.
// `project` maps [x, y, z] to [sx, sy] or null when behind the camera.
export function nearestEdge(edges, project, x, y, maxDistance = 10) {
  let best = null
  let bestDistance = maxDistance
  for (const edge of edges || []) {
    const points = Array.isArray(edge.points) ? edge.points : []
    const screen = []
    for (const point of points) {
      const projected = project(point)
      if (projected) screen.push(projected)
    }
    if (!screen.length) continue
    if (screen.length === 1) {
      const distance = Math.hypot(x - screen[0][0], y - screen[0][1])
      if (distance <= bestDistance) {
        best = edge.id
        bestDistance = distance
      }
      continue
    }
    for (let i = 1; i < screen.length; i += 1) {
      const distance = pointToSegmentDistance(x, y, screen[i - 1][0], screen[i - 1][1], screen[i][0], screen[i][1])
      if (distance <= bestDistance) {
        best = edge.id
        bestDistance = distance
      }
    }
  }
  return best
}
