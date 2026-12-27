import { resolveReference } from './references.js'
import { imageToCadTool } from './image-to-cad.js'
import { designTool } from './design.js'
import { createActivity } from './activity.js'
/**
 * SimpleCADforDSH out-of-tree dsh plugin. Registers CAD tools; does not live in
 * deepseek-harness / text-to-cad / Multi-Agent-CAD.
 */
import { dirname, join } from 'node:path'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { attachCadRoutes } from './routes.js'
import { runCadCli } from './cli.js'
import { createCadWorker } from './worker.js'

export const name = 'simplecadfordsh'
export const inject = ['tools', 'webServer', 'skills']

const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = join(PLUGIN_DIR, '..')
const CLI = join(PROJECT_ROOT, 'runtime', 'cad_cli.py')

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

function textResult(value) {
  return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
}

const nameSchema = {
  type: 'string',
  description: 'Part stem. Files live under models/<name>.*',
}

const sizeSchema = {
  type: 'array',
  description: 'Axis-aligned bounding box in mm [X, Y, Z].',
  items: { type: 'number' },
  minItems: 3,
  maxItems: 3,
}

// dsh output schemas reject minItems/maxItems (parameters still allow them).
const sizeOutSchema = {
  type: 'array',
  description: 'Axis-aligned bounding box in mm [X, Y, Z].',
  items: { type: 'number' },
}

const qaSchema = {
  type: 'object',
  description: 'Geometry checks: overall_dimension (if expect_size given), single_body, watertight.',
  additionalProperties: true,
  properties: {
    pass: { type: 'boolean' },
    tolerance_mm: { type: 'number' },
    checks: { type: 'array', items: { type: 'object' } },
  },
}

const factsSchema = {
  type: 'object',
  additionalProperties: true,
  properties: {
    size_mm: sizeOutSchema,
    center_mm: sizeOutSchema,
    volume_mm3: { type: 'number' },
    solid_count: { type: 'integer' },
    is_valid: { type: 'boolean' },
  },
}

function outputSchema(required, properties) {
  return {
    schema: {
      type: 'object',
      additionalProperties: true,
      required,
      properties: { ok: { type: 'boolean' }, error: { type: 'string' }, ...properties },
    },
    render: (_args, value) => textResult(value),
  }
}

function viewerUrl(name) {
  return `/simplecadfordsh/view?name=${encodeURIComponent(name)}`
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
  const design = activity.track(designTool(join(PROJECT_ROOT, 'models'), workerJob))
  ctx.tools.register({...design, output: outputSchema(['ok'], {name:{type:'string'}})})
  attachCadRoutes(ctx, {
    design,
    activity,
    modelsDir: join(PROJECT_ROOT, 'models'),
    previewDir: join(PROJECT_ROOT, 'viewer'),
    pythonBin: pythonBin(),
    cli: CLI,
    projectRoot: PROJECT_ROOT,
    workerJob,
  })

  register({
    name:'simplecadfordsh_resolve_reference',
    description:'Validate the complete CAD geometry snapshot embedded in the user message. No reference files or server-side cache are used. Always call before using referenced geometry. Check valid/editable/status and document revision. Stale references require user reselection; snapshot_only drafts are read-only historical input. Contains precise face/edge/vertex/body/feature or 2D sketch data in mm.',
    parameters:{type:'object',required:['reference'],properties:{reference:{type:'object',additionalProperties:true,description:'Complete geometry snapshot JSON from the user message.'},sessionId:{type:'string'}}},
    output: outputSchema(['ok', 'valid', 'editable', 'entities'], {
      id: { type: 'string' },
      name: { type: 'string' },
      valid: { type: 'boolean' },
      editable: { type: 'boolean' },
      status: { type: 'string' },
      revision: { type: 'string' },
      entities: { type: 'array', items: { type: 'object', additionalProperties: true } },
    }),
    async execute(args){
      return resolveReference({modelsDir:join(PROJECT_ROOT,'models'),projectRoot:PROJECT_ROOT},args.reference,args.sessionId)
    },
  })
  register({
    name: 'simplecadfordsh_brief',
    description:
      'Save a structured CAD brief to models/<name>.brief.json before writing code. '
      + 'Use when the user describes a part: lock overall_size_mm and special_features, then call simplecadfordsh_gen with the same expect_size.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['name', 'overall_size_mm'],
      properties: {
        name: nameSchema,
        overall_size_mm: sizeSchema,
        units: { type: 'string', description: 'Length unit. Default mm.' },
        single_body: { type: 'boolean', description: 'Whether QA should require exactly one solid. Default true.' },
        watertight: { type: 'boolean', description: 'Whether QA should require a valid closed solid. Default true.' },
        special_features: {
          type: 'array',
          items: { type: 'string' },
          description: 'Intent labels stored on the engineering IR, e.g. "4 holes on PCD 50".',
        },
        intent: { type: 'string', description: 'One-line design intent for the IR.' },
        notes: { type: 'string', description: 'Free-form notes; copied into IR.intent if intent is empty.' },
        task_type: {
          type: 'string',
          enum: ['part', 'edit', 'assembly'],
          description: 'Workflow hint stored on IR meta. Default part.',
        },
        origin: {
          type: 'string',
          description: 'Coordinate origin convention, e.g. "center of top face" or "part center".',
        },
        validation_targets: {
          type: 'array',
          description: 'Optional measure targets for later simplecadfordsh_measure rounds.',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['axis', 'expected_mm'],
            properties: {
              id: { type: 'string' },
              axis: { type: 'string', enum: ['X', 'Y', 'Z'] },
              expected_mm: { type: 'number' },
              tol_mm: { type: 'number' },
            },
          },
        },
      },
    },
    output: outputSchema(['ok', 'name', 'brief', 'path'], {
      name: { type: 'string' },
      brief: { type: 'object' },
      ir: { type: 'object' },
      path: { type: 'string' },
      ir_path: { type: 'string' },
    }),
    timeoutMs: 15000,
    async execute(args, exec) {
      const payload = {
        overall_size_mm: args.overall_size_mm,
        units: args.units,
        single_body: args.single_body,
        watertight: args.watertight,
        special_features: args.special_features,
        intent: args.intent,
        notes: args.notes,
        task_type: args.task_type,
        origin: args.origin,
        validation_targets: args.validation_targets,
      }
      return runCli(
        ['brief', '--name', String(args.name), '--json-stdin'],
        exec?.signal,
        JSON.stringify(payload),
      )
    },
  })

  register({
    name: 'simplecadfordsh_gen',
    description:
      'Write models/<name>.step.py, run gen_step(), export STEP+GLB, return facts plus qa. The in-page SimpleCADforDSH pane opens on the right. '
      + 'ALWAYS pass expect_size from the brief/spec. Do not call simplecadfordsh_inspect or simplecadfordsh_qa right after this. '
      + 'source must be complete Python with from build123d import * and def gen_step() returning one solid. Hole(r) is a radius.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['name', 'source'],
      properties: {
        name: { type: 'string', description: 'Part stem, written to models/<name>.step.py' },
        source: { type: 'string', description: 'Full build123d Python source with gen_step()' },
        expect_size: sizeSchema,
        ref_image: { type: 'string', description: 'Optional path to a reference image for CAD-vs-image similarity (silhouette IoU).' },
      },
    },
    output: outputSchema(['ok', 'script', 'step', 'facts', 'qa'], {
      name: { type: 'string' },
      script: { type: 'string' },
      step: { type: 'string' },
      facts: factsSchema,
      qa: qaSchema,
      similarity: { type: 'object', additionalProperties: true },
      advice: { type: 'object', additionalProperties: true },
      open: { type: 'string' },
    }),
    timeoutMs: 180000,
    async execute(args, exec) {
      const cliArgs = ['write-gen', '--name', String(args.name), '--source-stdin']
      if (Array.isArray(args.expect_size) && args.expect_size.length === 3) {
        cliArgs.push('--expect-size', args.expect_size.map(Number).join(','))
      }
      if (args.ref_image) cliArgs.push('--ref', String(args.ref_image))
      const result = await runCli(cliArgs, exec?.signal, String(args.source))
      result.open = viewerUrl(args.name)
      return result
    },
  })

  register({
    name: 'simplecadfordsh_inspect',
    description:
      'Re-measure an existing models/<name>.step.py without rewriting it. Skip after simplecadfordsh_gen. Use simplecadfordsh_qa if you only need pass/fail checks.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['name'],
      properties: {
        name: nameSchema,
        expect_size: sizeSchema,
        ref_image: { type: 'string', description: 'Optional reference image path to compute CAD-vs-image similarity.' },
      },
    },
    output: outputSchema(['ok', 'script', 'facts', 'qa'], {
      name: { type: 'string' },
      script: { type: 'string' },
      facts: factsSchema,
      qa: qaSchema,
      similarity: { type: 'object', additionalProperties: true },
      advice: { type: 'object', additionalProperties: true },
    }),
    timeoutMs: 120000,
    async execute(args, exec) {
      const cliArgs = ['inspect', String(args.name)]
      if (Array.isArray(args.expect_size) && args.expect_size.length === 3) {
        cliArgs.push('--expect-size', args.expect_size.map(Number).join(','))
      }
      if (args.ref_image) cliArgs.push('--ref', String(args.ref_image))
      return runCli(cliArgs, exec?.signal)
    },
  })

  register({
    name: 'simplecadfordsh_qa',
    description:
      'Re-check an existing part: overall_dimension (if expect_size set), single_body, watertight. '
      + 'Skip after simplecadfordsh_gen — that call already returns qa. Use when reviewing a file already on disk.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['name'],
      properties: {
        name: nameSchema,
        expect_size: sizeSchema,
        ref_image: { type: 'string', description: 'Optional reference image path to compute CAD-vs-image similarity.' },
      },
    },
    output: outputSchema(['ok', 'script', 'facts', 'qa'], {
      name: { type: 'string' },
      script: { type: 'string' },
      facts: factsSchema,
      qa: qaSchema,
      similarity: { type: 'object', additionalProperties: true },
      advice: { type: 'object', additionalProperties: true },
    }),
    timeoutMs: 120000,
    async execute(args, exec) {
      const cliArgs = ['qa', String(args.name)]
      if (Array.isArray(args.expect_size) && args.expect_size.length === 3) {
        cliArgs.push('--expect-size', args.expect_size.map(Number).join(','))
      }
      if (args.ref_image) cliArgs.push('--ref', String(args.ref_image))
      return runCli(cliArgs, exec?.signal)
    },
  })

  register({
    name: 'simplecadfordsh_measure',
    description:
      'Measure named overall-axis sizes on an existing part (X/Y/Z bounding-box edges). '
      + 'Use for spec lines like "width 80 mm". Feature-to-feature distances are not supported yet.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['name', 'checks'],
      properties: {
        name: nameSchema,
        checks: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['axis', 'expected_mm'],
            properties: {
              id: { type: 'string', description: 'Label, e.g. overall_x' },
              axis: { type: 'string', enum: ['X', 'Y', 'Z'] },
              expected_mm: { type: 'number' },
              tol_mm: { type: 'number', description: 'Override default 0.2 mm' },
            },
          },
        },
      },
    },
    output: outputSchema(['ok', 'script', 'measurements'], {
      name: { type: 'string' },
      script: { type: 'string' },
      facts: factsSchema,
      measurements: { type: 'array', items: { type: 'object' } },
    }),
    timeoutMs: 120000,
    async execute(args, exec) {
      return runCli(
        ['measure', String(args.name), '--json-stdin'],
        exec?.signal,
        JSON.stringify(args.checks),
      )
    },
  })

  register({
    name: 'simplecadfordsh_export',
    description:
      'Export an existing models/<name>.step.py to mesh formats. Does not rewrite source. '
      + 'formats: stl (print/DfAM) and/or glb (preview). 3mf is not implemented yet.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['name'],
      properties: {
        name: nameSchema,
        formats: {
          type: 'array',
          description: 'One or more of stl, glb. Default [stl].',
          items: { type: 'string', enum: ['stl', 'glb'] },
          minItems: 1,
        },
      },
    },
    output: outputSchema(['ok', 'name', 'exports'], {
      name: { type: 'string' },
      script: { type: 'string' },
      exports: {
        type: 'object',
        additionalProperties: true,
        properties: {
          stl: { type: 'string' },
          glb: { type: 'string' },
        },
      },
    }),
    timeoutMs: 180000,
    async execute(args, exec) {
      const cliArgs = ['export', String(args.name)]
      const formats = Array.isArray(args.formats) && args.formats.length ? args.formats : ['stl']
      for (const fmt of formats) cliArgs.push('--format', String(fmt))
      return runCli(cliArgs, exec?.signal)
    },
  })

  register({
    name: 'simplecadfordsh_params',
    description:
      'Read editable parametric fields (length, width, height, hole_d) for models/<name>. '
      + 'Use before simplecadfordsh_apply or when the user asks what can be changed without opening the viewer.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['name'],
      properties: {
        name: nameSchema,
      },
    },
    output: outputSchema(['ok', 'name', 'values'], {
      name: { type: 'string' },
      values: {
        type: 'object',
        additionalProperties: true,
        properties: {
          length: { type: 'number' },
          width: { type: 'number' },
          height: { type: 'number' },
          hole_d: { type: 'number' },
        },
      },
      fields: { type: 'array', items: { type: 'object' } },
    }),
    timeoutMs: 30000,
    async execute(args, exec) {
      return runCli(['params', String(args.name)], exec?.signal)
    },
  })

  register({
    name: 'simplecadfordsh_apply',
    description:
      'Apply parametric edits to models/<name>.step.py, regenerate STEP+GLB, return fresh facts/qa. '
      + 'Same effect as clicking a face in the SimpleCADforDSH pane. Pass only keys you want to change.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['name', 'params'],
      properties: {
        name: nameSchema,
        params: {
          type: 'object',
          additionalProperties: false,
          properties: {
            length: { type: 'number', description: 'Overall X size in mm' },
            width: { type: 'number', description: 'Overall Y size in mm' },
            height: { type: 'number', description: 'Overall Z size in mm' },
            hole_d: { type: 'number', description: 'Center hole diameter in mm' },
          },
        },
      },
    },
    output: outputSchema(['ok', 'name', 'script', 'step', 'facts', 'qa'], {
      name: { type: 'string' },
      script: { type: 'string' },
      step: { type: 'string' },
      facts: factsSchema,
      qa: qaSchema,
      params: { type: 'object', additionalProperties: true },
      open: { type: 'string' },
    }),
    timeoutMs: 180000,
    async execute(args, exec) {
      const result = await workerJob({ cmd: 'apply', name: String(args.name), params: args.params }, { signal: exec?.signal })
      result.open = viewerUrl(args.name)
      return result
    },
  })

  register({
    name: 'simplecadfordsh_preview',
    description:
      'Show models/<name> in the in-page SimpleCADforDSH pane (right side of the dsh window). '
      + 'Call when the user wants to see or tweak an existing part. simplecadfordsh_gen already opens that pane.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['name'],
      properties: {
        name: nameSchema,
      },
    },
    output: outputSchema(['ok', 'name', 'artifacts', 'open'], {
      name: { type: 'string' },
      artifacts: { type: 'object', additionalProperties: true },
      open: { type: 'string' },
      hint: { type: 'string' },
    }),
    timeoutMs: 180000,
    async execute(args, exec) {
      const result = await runCli(['preview', String(args.name)], exec?.signal)
      result.open = viewerUrl(args.name)
      result.hint = 'CAD 分屏在同一 dsh 窗口右侧。点对话里的「分屏查看」或等生成完成后自动打开。'
      return result
    },
  })

  register({
    name: 'simplecadfordsh_snapshot',
    description:
      'Render PNG orthographic (iso/front/right/top) views of a part to models/<name>.view_*.png. '
      + 'Used by similarity and for human review; does not rewrite the model.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['name'],
      properties: {
        name: nameSchema,
        views: {
          type: 'array',
          description: 'Camera views to render. Default [iso, front, right, top].',
          items: { type: 'string', enum: ['iso', 'front', 'right', 'top'] },
        },
      },
    },
    output: outputSchema(['ok', 'name', 'images'], {
      name: { type: 'string' },
      images: { type: 'array', items: { type: 'string' } },
    }),
    timeoutMs: 180000,
    async execute(args, exec) {
      return workerJob({
        cmd: 'snapshot',
        name: String(args.name),
        views: Array.isArray(args.views) ? args.views : [],
      }, { signal: exec?.signal })
    },
  })

  register({
    name: 'simplecadfordsh_similarity',
    description:
      'Compare a generated part against a reference image via silhouette IoU (front/right/top). '
      + 'Pass ref_image, or auto-use models/<name>.ref.png. Writes models/<name>.similarity.json and view PNGs. Advisory, never fails geometry QA.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['name'],
      properties: {
        name: nameSchema,
        ref_image: { type: 'string', description: 'Reference image path (parts photo/view). Optional: falls back to models/<name>.ref.png.' },
      },
    },
    output: outputSchema(['ok', 'name', 'similarity'], {
      name: { type: 'string' },
      similarity: { type: 'object', additionalProperties: true },
    }),
    timeoutMs: 180000,
    async execute(args, exec) {
      return workerJob({
        cmd: 'similarity',
        name: String(args.name),
        ref_image: args.ref_image ? String(args.ref_image) : '',
      }, { signal: exec?.signal })
    },
  })

  register({
    name: 'simplecadfordsh_advice',
    description:
      'Generate rule-based AI suggestions from the latest QA + similarity + IR (text prompt intent). '
      + 'Writes models/<name>.advice.json and returns it. Deterministic, no model call.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['name'],
      properties: {
        name: nameSchema,
      },
    },
    output: outputSchema(['ok', 'name', 'advice'], {
      name: { type: 'string' },
      advice: { type: 'object', additionalProperties: true },
    }),
    timeoutMs: 30000,
    async execute(args, exec) {
      return runCli(['advice', String(args.name)], exec?.signal)
    },
  })

  register({
    name: 'simplecadfordsh_feature',
    description:
      'Add, update or remove a FreeCAD-style feature on a feature model: sketch (rectangle/circle), pad (extrude), hole, boolean, fillet, chamfer, move, rotate, scale, mirror. '
      + 'Returns the updated feature tree plus fresh facts and qa; failed edits keep the previous model. Use simplecadfordsh_undo/redo for history.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['name', 'action'],
      properties: {
        name: nameSchema,
        action: { type: 'string', enum: ['add', 'update', 'remove'] },
        feature: {
          type: 'object',
          additionalProperties: true,
          description:
            'Feature: {type, params} or {params} for update. sketch {profile, length, width|diameter, plane, offset}; '
            + 'pad {height, direction}; hole {diameter, depth, x, y}; '
            + 'body {shape:box|cylinder|cone|sphere|torus,x,y,z,length,width,height,diameter,secondary,axis}; boolean {operation:union|subtract|intersect,target:body id (omit for main),tool:body id or @main,keep:boolean} or {operation,shape,length,width,height,diameter,x,y,z}; '
            + 'fillet {radius, edges}; chamfer {distance, edges}; linear {count,axis,pitch}; polar {count,axis,angle,x,y,z}; shell {face,thickness}; pocket {shape:box|cylinder|ellipse|polygon,x,y,z,length,width,diameter,vertices,height,direction,through}. Set sketched:true on a body for extrusion or revolve:X|Y with angle. Patterns, pockets and move/rotate/scale/mirror accept optional target body id. move {x,y,z}; rotate {axis:X|Y|Z,angle} in degrees; scale {factor} about world origin; mirror {plane:XY|XZ|YZ}.',
        },
        feature_id: { type: 'string', description: 'Existing feature id for update/remove.' },
        reference: { type: 'object', additionalProperties: true, description: 'Complete geometry snapshot from the message. Resolve first; validates document and revision before mutation. Use body/localIndex from resolved topology.' },
        revision: { type: 'string', description: 'Expected document revision; rejects concurrent edits.' },
      },
    },
    output: outputSchema(['ok', 'name', 'features'], {
      name: { type: 'string' },
      features: { type: 'array', items: { type: 'object', additionalProperties: true } },
      facts: factsSchema,
      qa: qaSchema,
      canUndo: { type: 'boolean' },
      canRedo: { type: 'boolean' },
      open: { type: 'string' },
    }),
    timeoutMs: 180000,
    async execute(args, exec) {
      let revision=args.revision
      if(args.reference){
        const ref=resolveReference({modelsDir:join(PROJECT_ROOT,'models'),projectRoot:PROJECT_ROOT},args.reference)
        if(!ref.valid||!ref.editable||ref.source!=='model'||ref.name!==args.name)
          throw Error('引用已失效、只读或属于其他文档，请重新选择对象')
        revision=ref.revision
      }
      const result = await workerJob({
        cmd: 'model',
        revision,
        action: String(args.action),
        name: String(args.name),
        feature: args.feature,
        feature_id: args.feature_id,
      }, { signal: exec?.signal })
      if (result.ok !== false) result.open = viewerUrl(args.name)
      return result
    },
  })

  for (const action of ['undo', 'redo']) {
    register({
      name: `simplecadfordsh_${action}`,
      description: action === 'undo'
        ? 'Undo the last feature edit on models/<name>.model.json and rebuild the model.'
        : 'Redo the last undone feature edit and rebuild the model.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['name'],
        properties: { name: nameSchema },
      },
      output: outputSchema(['ok', 'name', 'features'], {
        name: { type: 'string' },
        features: { type: 'array', items: { type: 'object', additionalProperties: true } },
        facts: factsSchema,
        qa: qaSchema,
        canUndo: { type: 'boolean' },
        canRedo: { type: 'boolean' },
        open: { type: 'string' },
      }),
      timeoutMs: 180000,
      async execute(args, exec) {
        const result = await workerJob({ cmd: 'model', action, name: String(args.name) }, { signal: exec?.signal })
        if (result.ok !== false) result.open = viewerUrl(args.name)
        return result
      },
    })
  }

  // Pre-warm the persistent build123d worker so the ~14s OCP import overlaps with
  // server startup instead of the first apply/gen. Errors are non-fatal: the
  // worker respawns on demand.
  try { worker.warm() } catch { /* ignore */ }
}
