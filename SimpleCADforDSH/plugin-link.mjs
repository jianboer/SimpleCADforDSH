import { lstatSync, realpathSync, symlinkSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'

// Windows realpathSync keeps the drive-letter case it was given, so the same
// folder can come back as D:\... from one call and d:\... from another.
function samePath(a, b) {
  return process.platform === 'win32'
    ? resolve(a).toLowerCase() === resolve(b).toLowerCase()
    : resolve(a) === resolve(b)
}

// Point the dsh profile's node_modules entry at the plugin. Idempotent, and
// repairs a stale/broken link instead of failing on a moved checkout.
export function ensurePluginLink(link, plugin) {
  const target = resolve(plugin)
  let current = null
  try { current = realpathSync(link) } catch { current = null }
  if (current !== null && samePath(current, target)) return
  let stat = null
  try { stat = lstatSync(link) } catch { stat = null }
  if (stat !== null) {
    // Only replace a link/junction we own; never delete a real directory.
    if (!stat.isSymbolicLink()) throw new Error(`Refusing to replace non-link path: ${link}`)
    unlinkSync(link)
  }
  symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir')
  if (!samePath(realpathSync(link), realpathSync(target))) throw new Error('Unexpected plugin link: ' + link)
}
