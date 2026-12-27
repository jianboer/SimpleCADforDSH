import type { ToolServices } from './tools.ts'
import { outputSchema, viewerUrl, nameSchema, qaSchema, factsSchema } from './schemas.ts'

export function registerPreview({ register, commands }: ToolServices) {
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
      return commands.parameters(String(args.name), exec?.signal)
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
      const result = await commands.execute({ cmd: 'apply', name: String(args.name), params: args.params }, exec?.signal)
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
      const result = await commands.execute({ cmd: 'preview', name: String(args.name) }, exec?.signal)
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
      return commands.view({
        cmd: 'snapshot',
        name: String(args.name),
        views: Array.isArray(args.views) ? args.views : [],
      }, exec?.signal)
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
      return commands.view({
        cmd: 'similarity',
        name: String(args.name),
        ref_image: args.ref_image ? String(args.ref_image) : '',
      }, exec?.signal)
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
      return commands.advice(String(args.name), exec?.signal)
    },
  })
}
