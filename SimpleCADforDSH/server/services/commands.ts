import type { CadCommand } from '../../shared/commands.ts'

interface ShapeRequest {
  name: string
  expect_size?: number[]
  ref_image?: string
}

type Result = Promise<Record<string, unknown>>
type ViewJob = { cmd: 'snapshot'; name: string; views: string[] }
  | { cmd: 'similarity'; name: string; ref_image: string }
type Worker = (job: CadCommand | ViewJob, options: { signal?: AbortSignal }) => Result
type Cli = (args: string[], signal?: AbortSignal, input?: string) => Result

export function createCommands(worker: Worker | undefined, cli: Cli) {
  // Both entry points use the same worker. Standalone HTTP hosts can use the CLI.
  function execute(job: CadCommand, signal?: AbortSignal, originalBody?: string): Result {
    if (worker) return worker(job, { signal })

    switch (job.cmd) {
      case 'model': {
        const args = ['model', '--action', job.action, '--name', job.name]
        if (['add', 'update', 'remove'].includes(job.action)) {
          return cli([...args, '--json-stdin'], signal, JSON.stringify(job))
        }
        return cli(args, signal)
      }
      case 'preview':
        return cli(['preview', job.name], signal)
      case 'import':
        return cli(['import', '--name', job.name, job.step], signal)
      case 'apply':
        return cli(['apply', '--json-stdin'], signal, originalBody ?? JSON.stringify(job))
    }
  }

  function shape(command: 'write-gen' | 'inspect' | 'qa', request: ShapeRequest, signal?: AbortSignal, source?: string) {
    const name = String(request.name)
    const args = command === 'write-gen'
      ? [command, '--name', name, '--source-stdin']
      : [command, name]
    if (Array.isArray(request.expect_size) && request.expect_size.length === 3) {
      args.push('--expect-size', request.expect_size.map(Number).join(','))
    }
    if (request.ref_image) args.push('--ref', String(request.ref_image))
    return cli(args, signal, source)
  }

  return {
    execute,
    shape,
    view(job: ViewJob, signal?: AbortSignal) {
      if (!worker) throw new Error('View operations require the CAD worker')
      return worker(job, { signal })
    },
    parameters: (name: string, signal?: AbortSignal) => cli(['params', name], signal),
    advice: (name: string, signal?: AbortSignal) => cli(['advice', name], signal),
    brief: (name: string, payload: unknown, signal?: AbortSignal) =>
      cli(['brief', '--name', name, '--json-stdin'], signal, JSON.stringify(payload)),
    measure: (name: string, checks: unknown, signal?: AbortSignal) =>
      cli(['measure', name, '--json-stdin'], signal, JSON.stringify(checks)),
    exportModel(name: string, formats: string[] | undefined, signal?: AbortSignal) {
      const selected = Array.isArray(formats) && formats.length ? formats : ['stl']
      return cli(['export', name, ...selected.flatMap(fmt => ['--format', String(fmt)])], signal)
    },
  }
}
