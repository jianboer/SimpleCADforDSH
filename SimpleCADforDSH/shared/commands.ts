export type ModelAction = 'get' | 'add' | 'update' | 'remove' | 'undo' | 'redo'

export interface ModelCommand {
  cmd: 'model'
  name: string
  action: ModelAction
  revision?: string
  feature?: unknown
  feature_id?: string
}

export type CadCommand =
  | ModelCommand
  | { cmd: 'preview'; name: string }
  | { cmd: 'import'; name: string; step: string }
  | { cmd: 'apply'; name: string; params: Record<string, unknown> }

export const cadBase = '/simplecadfordsh'
