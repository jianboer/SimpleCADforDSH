import type { ToolServices } from './tools.ts'
import { outputSchema, viewerUrl, nameSchema, sizeSchema, qaSchema, factsSchema } from './schemas.ts'

export function registerGeneration({ register, commands, resolve }: ToolServices) {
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
      return resolve(args.reference,args.sessionId)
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
      return commands.brief(String(args.name), payload, exec?.signal)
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
      const result = await commands.shape('write-gen', args, exec?.signal, String(args.source))
      result.open = viewerUrl(args.name)
      return result
    },
  })
}
