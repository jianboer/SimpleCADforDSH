import type { createCommands } from '../services/commands.ts'
import type { outputSchema } from './schemas.ts'

type Part = { name: string }
type Shape = Part & { expect_size?: number[]; ref_image?: string }
type Snapshot = Record<string, unknown>

interface Inputs {
  resolve_reference: { reference: Snapshot; sessionId?: string }
  brief: Part & Record<string, unknown>
  gen: Shape & { source: string }
  inspect: Shape
  qa: Shape
  measure: Part & { checks: unknown[] }
  export: Part & { formats?: string[] }
  params: Part
  apply: Part & { params: Record<string, unknown> }
  preview: Part
  snapshot: Part & { views?: string[] }
  similarity: Part & { ref_image?: string }
  advice: Part
  feature: Part & {
    action: 'add' | 'update' | 'remove'
    feature?: unknown
    feature_id?: string
    revision?: string
    reference?: Snapshot
  }
  undo: Part
  redo: Part
}

interface Tool<K extends keyof Inputs> {
  name: `simplecadfordsh_${K}`
  description: string
  parameters: Record<string, unknown>
  output: ReturnType<typeof outputSchema>
  timeoutMs?: number
  execute(args: Inputs[K], context?: { signal?: AbortSignal }): Promise<unknown>
}

export interface ToolServices {
  register<K extends keyof Inputs>(tool: Tool<K>): void
  commands: ReturnType<typeof createCommands>
  resolve(reference: Snapshot, sessionId?: string): {
    valid: boolean; editable: boolean; source: string; name: string; revision: string
  }
}
