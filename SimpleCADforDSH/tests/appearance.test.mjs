import test from 'node:test'
import assert from 'node:assert/strict'
import { CAD_LOOK, isDefaultGlbMaterial } from '../client/viewport/appearance.js'

const material = (changes = {}) => ({
  isMeshStandardMaterial: true, name: '', map: null,
  color: { getHex: () => 0xffffff }, metalness: 1, roughness: 1, ...changes,
})
test('replace only GLTFLoader default metallic material', () => {
  assert.equal(isDefaultGlbMaterial(material()), true)
  assert.equal(isDefaultGlbMaterial(material({ metalness: 0, roughness: 0.8 })), false)
  assert.equal(isDefaultGlbMaterial(material({ color: { getHex: () => 0xc8ccd2 } })), false)
  assert.equal(isDefaultGlbMaterial(material({ name: 'cad' })), false)
  assert.equal(isDefaultGlbMaterial(material({ map: {} })), false)
  assert.equal(isDefaultGlbMaterial(null), false)
})
test('part, edge and fill colors differ per theme', () => {
  for (const look of Object.values(CAD_LOOK)) {
    assert.equal(typeof look.part, 'number')
    assert.equal(typeof look.edge, 'number')
    assert.ok(look.ground !== look.sky)
  }
})
