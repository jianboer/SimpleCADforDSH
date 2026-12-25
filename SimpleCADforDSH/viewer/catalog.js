export const PARAM_ORDER = ['length', 'width', 'height', 'hole_d']
export const PARAM_LABELS = {
  length: '长度', width: '宽度', height: '厚度', hole_d: '中心孔',
}

export function normalizeCatalog(raw) {
  const names = Array.isArray(raw?.names) ? raw.names : []
  let parts = Array.isArray(raw?.parts) ? raw.parts : []
  if (!parts.length && names.length) {
    parts = names.map((item) => ({
      name: item,
      hasScript: false,
      hasStep: false,
      hasGlb: false,
      hasIr: false,
    }))
  }
  return { names, parts }
}

export function dimensionRows(params) {
  return PARAM_ORDER.filter(key => key !== 'hole_d' || params[key] != null).map(key => ({
    feature: key === 'hole_d' ? 'hole' : key,
    label: PARAM_LABELS[key],
    value: params[key] == null ? '—' : Number(params[key]).toFixed(key === 'hole_d' ? 1 : 2),
  }))
}
