import { mkdirSync } from 'node:fs'
import { join, basename } from 'node:path'
import artifacts from '../../shared/artifacts.json' with { type: 'json' }

export const documentExtensions = artifacts.document
export const generatedExtensions = new Set([
  ...documentExtensions, ...artifacts.exchange, ...artifacts.metadata,
])
const suffixes = [...documentExtensions, ...artifacts.exchange, ...artifacts.references]

export function artifactOwner(file) {
  if (typeof file !== 'string' || basename(file) !== file) return null
  const base = /^\.(.+)\.base\.step$/.exec(file)
  const suffix = suffixes.find(ext => file.endsWith(ext))
  const name = base?.[1] ?? (suffix ? file.slice(0, -suffix.length) : '')
  return /^[\p{L}\p{N}_-]{1,64}$/u.test(name) ? name : null
}

export function artifactPath(root, file) {
  return join(root, artifactOwner(file) ?? '', file)
}

export function modelFile(root, file) {
  const owner = artifactOwner(file)
  if (owner) mkdirSync(join(root, owner), { recursive: true })
  return join(root, owner ?? '', file)
}
