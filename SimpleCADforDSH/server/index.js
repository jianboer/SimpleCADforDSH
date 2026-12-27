import { resolveReference } from './agent/references.js'
import { registerGeneration } from './agent/generation.ts'
import { registerInspection } from './agent/inspection.ts'
import { registerPreview } from './agent/preview.ts'
import { registerEditing } from './agent/editing.ts'
import { createCommands } from './services/commands.ts'
import { outputSchema, sizeSchema, factsSchema, qaSchema } from './agent/schemas.ts'
import { imageToCadTool } from './agent/image-to-cad.js'
import { createDesignService } from './services/design.js'
import { designTool } from './agent/design.js'
import { createActivity } from './agent/activity.js'
/**
 * SimpleCADforDSH out-of-tree dsh plugin. Registers CAD tools; does not live in
 * deepseek-harness / text-to-cad / Multi-Agent-CAD.
 */
import { dirname, join } from 'node:path'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { attachCadRoutes } from './routes/routes.js'
import { runCadCli } from './worker/cli.js'
import { createCadWorker } from './worker/worker.js'

export const name = 'simplecadfordsh'
export const inject = ['tools', 'webServer', 'skills']

const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = join(PLUGIN_DIR, '..')
const CLI = join(PROJECT_ROOT, 'kernel', 'cad_cli.py')

function pythonBin() {
  const configured = process.env.SIMPLECADFORDSH_PYTHON?.trim()
  if (!configured) {
    throw new Error(
      'SIMPLECADFORDSH_PYTHON is not set. Point it at the active Conda environment Python '
      + '(for example, set SIMPLECADFORDSH_PYTHON to <conda-env>/python.exe) before starting dsh.',
    )
  }
  return configured
}

function runCli(cliArgs, signal, stdinText) {
  return runCadCli({ pythonBin: pythonBin(), cli: CLI, cwd: PROJECT_ROOT, args: cliArgs, signal, stdinText })
}

export function apply(ctx) {
  // Plugin-owned skills must not depend on workspace filesystem discovery.
  for(const name of ['text-to-cad','image-to-cad','text-retrieval-cad','img-retrieval-cad']){
    const directory=join(PROJECT_ROOT,'skills',name)
    const path=join(directory,'SKILL.md')
    const raw=readFileSync(path,'utf8').replace(/^\uFEFF/,'')
    const header=/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw)
    const description=header?.[1].match(/^description:\s*(.+)$/m)?.[1].trim()
    if(!header||!description)throw Error('Invalid bundled CAD skill: '+name)
    ctx.skills.register({name,description,content:raw.slice(header[0].length).trim(),
      source:'bundled',resourceBase:{kind:'directory',path:directory},path})
  }
  const activity = createActivity(join(PROJECT_ROOT, 'models'))
  const worker = createCadWorker({ pythonBin: pythonBin(), cli: CLI, cwd: PROJECT_ROOT })
  const workerJob = worker.job
  const commands = createCommands(workerJob, runCli)
  const register = tool => ctx.tools.register(activity.track(tool))
  ctx.tools.register({
    name: 'simplecadfordsh_retrieve',
    description: 'Search existing local CAD parts without generating or modifying them. Use text-retrieval-cad for keywords or dimensions, img-retrieval-cad for image similarity. Supply at least one search criterion.',
    parameters: {type:'object', additionalProperties:false, properties:{
      query:{type:'string', description:'Space-separated part numbers, Chinese or English categories and feature keywords.'},
      images:{type:'array', items:{type:'string'}, minItems:1, maxItems:4, description:'Absolute local image paths, one view of the same part per file.'},
      size_mm:{...sizeSchema, description:'Overall box in mm, arbitrary axis order. Ranks by proximity.'},
      limit:{type:'integer', minimum:1, maximum:10},
    }},
    output:outputSchema(['ok'], {matches:{type:'array',items:{type:'object',additionalProperties:true}}}),
    timeoutMs:180000,
    execute: (args, exec) => workerJob({cmd:'retrieve', criteria:args}, {signal:exec?.signal}),
  })
  register({...imageToCadTool(PROJECT_ROOT,workerJob),output:outputSchema(['ok','name'],{
    name:{type:'string'},facts:factsSchema,qa:qaSchema,
    review_images:{type:'array',items:{type:'object',properties:{path:{type:'string'}}}},
    visual_review:{type:'string'},next_action:{type:'string'},open:{type:'string'},
  })})
  const design = activity.track(designTool(createDesignService(join(PROJECT_ROOT, 'models'), workerJob)))
  ctx.tools.register({...design, output: outputSchema(['ok'], {name:{type:'string'}})})
  attachCadRoutes(ctx, {
    commands,
    design,
    activity,
    modelsDir: join(PROJECT_ROOT, 'models'),
    previewDir: join(PROJECT_ROOT, 'client', 'viewport'),
    pythonBin: pythonBin(),
    cli: CLI,
    projectRoot: PROJECT_ROOT,
    workerJob,
  })

  const paths = { modelsDir: join(PROJECT_ROOT, 'models'), projectRoot: PROJECT_ROOT }
  const services = {
    register, commands,
    resolve: (reference, sessionId) => resolveReference(paths, reference, sessionId),
  }
  registerGeneration(services)
  registerInspection(services)
  registerPreview(services)
  registerEditing(services)

  // Pre-warm the persistent build123d worker so the ~14s OCP import overlaps with
  // server startup instead of the first apply/gen. Errors are non-fatal: the
  // worker respawns on demand.
  try { worker.warm() } catch { /* ignore */ }
}
