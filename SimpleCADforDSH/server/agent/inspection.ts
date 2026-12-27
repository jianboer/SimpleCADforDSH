import type { ToolServices } from './tools.ts'
import { outputSchema, nameSchema, sizeSchema, qaSchema, factsSchema } from './schemas.ts'

export function registerInspection({ register, commands }: ToolServices) {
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
      return commands.shape('inspect', args, exec?.signal)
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
      return commands.shape('qa', args, exec?.signal)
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
      return commands.measure(String(args.name), args.checks, exec?.signal)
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
      return commands.exportModel(String(args.name), args.formats, exec?.signal)
    },
  })
}
