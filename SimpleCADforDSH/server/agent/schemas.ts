function textResult(value: unknown) {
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

export function outputSchema(required: string[], properties: Record<string, unknown>) {
  return {
    schema: {
      type: 'object',
      additionalProperties: true,
      required,
      properties: { ok: { type: 'boolean' }, error: { type: 'string' }, ...properties },
    },
    render: (_args: unknown, value: unknown) => textResult(value),
  }
}

export function viewerUrl(name: string) {
  return `/simplecadfordsh/view?name=${encodeURIComponent(name)}`
}

export { nameSchema, sizeSchema, factsSchema, qaSchema }
