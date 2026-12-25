import { runtimeHome } from './runtime-home.mjs'
import { existsSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

if (existsSync('.env.local')) process.loadEnvFile('.env.local')
if (!existsSync('node_modules/three/build/three.module.js') || !existsSync('node_modules/esbuild/package.json')) {
  const install = spawnSync(process.execPath, [process.env.npm_execpath, 'install', '--include=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { stdio: 'inherit' })
  if (install.status !== 0) throw new Error('Could not install Three.js')
}
await import('./build.mjs')
const env = process.env
env.DSH_HOME = runtimeHome(env)
env.SIMPLECADFORDSH_PYTHON ||= 'python'
const check = spawnSync(env.SIMPLECADFORDSH_PYTHON, ['-c', 'import build123d'], {
  stdio: ['ignore', 'inherit', 'pipe'], encoding: 'utf8',
})
if (check.error) throw check.error
// Suppress only the known fontTools diagnostic after a successful import.
const fontNotice = /^'name' table stringOffset incorrect\. Expected: 222; Actual: 224\r?\n?$/gm
process.stderr.write(check.status === 0 ? check.stderr.replace(fontNotice, '') : check.stderr)
if (check.status !== 0) throw new Error('Set SIMPLECADFORDSH_PYTHON in .env.local to a Python with build123d.')

const modules = resolve(env.DSH_HOME, 'profiles/node_modules')
mkdirSync(modules, { recursive: true })
const link = resolve(modules, 'simplecadfordsh')
const plugin = resolve('SimpleCADforDSH/host')
if (!existsSync(link)) symlinkSync(plugin, link, 'junction')
if (realpathSync(link) !== realpathSync(plugin)) throw new Error('Unexpected plugin link: ' + link)

const patch = resolve(env.DSH_HOME, 'simplecad.patch.json')
writeFileSync(patch, JSON.stringify([
  { id: 'skill-filesystem', config: { customSkillDirs: [resolve('SimpleCADforDSH/skills')] } },
  { insert: [{ id: 'simplecadfordsh', name: 'simplecadfordsh' }] }
]))
const cli = env.DSH_CLI || 'third_party/deepseek-harness/apps/cli/lib/bin.js'
const args = ['web', '--patch', patch, '--no-open', '--port', env.SIMPLECAD_PORT || '3080']
const command = existsSync(cli) ? [cli] : [env.npm_execpath, 'exec', '--yes', '--registry=https://registry.npmjs.org', '--', '@deepseek-ai/dsh@0.3.0-rc.4']
const result = spawnSync(process.execPath, [...command, ...args], { stdio: 'inherit' })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
