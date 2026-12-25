// FreeCAD-style shaded look: a matte neutral-grey part whose shading comes
// from a camera-following headlight plus a soft sky/ground fill, so visible
// faces stay readable at every orbit angle instead of turning black.
export const CAD_LOOK = {
  dark: { part: 0xc8ccd2, edge: 0x323842, sky: 0xffffff, ground: 0x5a6270 },
  light: { part: 0xb9c2cd, edge: 0x46505e, sky: 0xffffff, ground: 0x7e8794 },
}

// GLTFLoader substitutes a white metallic PBR material (metalness 1, roughness
// 1) for primitives that carry no material. Metals have no diffuse term, and
// the viewer has no environment map, so such previews render almost black.
export function isDefaultGlbMaterial(material) {
  return Boolean(material)
    && material.isMeshStandardMaterial === true
    && !material.name
    && !material.map
    && material.color?.getHex?.() === 0xffffff
    && material.metalness === 1
    && material.roughness === 1
}
