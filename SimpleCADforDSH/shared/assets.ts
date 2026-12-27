export type Asset = {kind:'file', path:string, stem:string, name:string}
type Entry = Asset | {kind:'dir', children:Entry[]}
export function groupAssets(entries: Entry[]) {
  const rows = new Map<string, {id:string, name:string, folder:string, files:Asset[]}>()
  function visit(entry: Entry) {
    if (entry.kind === 'dir') return entry.children.forEach(visit)
    const folder = entry.path.slice(0, entry.path.lastIndexOf('/') + 1)
    const id = folder + entry.stem
    const row = rows.get(id) ?? {id, name:entry.stem, folder, files:[] as Asset[]}
    row.files.push(entry)
    rows.set(id, row)
  }
  entries.forEach(visit)
  return [...rows.values()]
}
