export function displacement(start,end) {
  const delta = end.map((v,i)=>v-start[i])
  return {delta,distance:Math.hypot(...delta)}
}

export function massGrams(volumeMm3,density) {
  return volumeMm3 / 1000 * density
}

export function renderProperties(facts) {
  const panel = document.getElementById('physical')
  panel.hidden = !facts
  if (!facts) return
  const density = panel.querySelector('input')
  const write = (key,value)=>{ panel.querySelector('[data-value="'+key+'"]').textContent=value }
  write('size',facts.size_mm.join(' × ')+' mm')
  write('volume',facts.volume_mm3 == null ? '—' : facts.volume_mm3.toFixed(2)+' mm³')
  write('area',facts.area_mm2 == null ? '—' : facts.area_mm2.toFixed(2)+' mm²')
  write('count',facts.solid_count)
  density.oninput = ()=>{
    const d = density.valueAsNumber
    write('mass',d>0 && facts.volume_mm3!=null ? massGrams(facts.volume_mm3,d).toFixed(3)+' g' : '—')
  }
  density.oninput()
}
