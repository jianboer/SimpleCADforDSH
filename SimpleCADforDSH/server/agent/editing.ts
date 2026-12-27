import type { ToolServices } from './tools.ts'
import { outputSchema, viewerUrl, nameSchema, qaSchema, factsSchema } from './schemas.ts'

export function registerEditing({ register, commands, resolve }: ToolServices) {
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
        const ref=resolve(args.reference)
        if(!ref.valid||!ref.editable||ref.source!=='model'||ref.name!==args.name)
          throw Error('引用已失效、只读或属于其他文档，请重新选择对象')
        revision=ref.revision
      }
      const result = await commands.execute({
        cmd: 'model',
        revision,
        action: args.action,
        name: String(args.name),
        feature: args.feature,
        feature_id: args.feature_id,
      }, exec?.signal)
      if (result.ok !== false) result.open = viewerUrl(args.name)
      return result
    },
  })

  for (const action of ['undo', 'redo'] as const) {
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
        const result = await commands.execute({ cmd: 'model', action, name: String(args.name) }, exec?.signal)
        if (result.ok !== false) result.open = viewerUrl(args.name)
        return result
      },
    })
  }
}
