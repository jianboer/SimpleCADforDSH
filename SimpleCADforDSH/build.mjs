import { build } from 'esbuild'
import { readFileSync } from 'node:fs'

// Harness owns React and the module registry. Keep a single React instance.
const css = readFileSync(new URL('./client/shell.css', import.meta.url), 'utf8')
await build({
  entryPoints: ['SimpleCADforDSH/client/main.tsx'],
  outfile: 'SimpleCADforDSH/server/client.js',
  bundle: true, format: 'cjs', external: ['react'], target: 'es2022',
  define: { CAD_CSS: JSON.stringify(css) },
  banner: { js: "window.__ModuleLoader__.load({ id: 'simplecadfordsh', factory: (require) => { const module = { exports: {} };" },
  footer: { js: 'return module.exports; } });' }
})
