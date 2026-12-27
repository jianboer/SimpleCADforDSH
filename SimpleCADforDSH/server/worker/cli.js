import { spawn } from 'node:child_process'

// One-shot CAD CLI call: spawn python, feed stdin, parse the last stdout line
// as JSON. Supports cancellation through `signal` and an optional timeout.
export function runCadCli({ pythonBin, cli, cwd, args, stdinText, signal, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const child = spawn(pythonBin, [cli, ...args], {
      cwd,
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    const cleanup = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      cleanup()
      fn(value)
    }
    const interrupt = (message) => {
      try { child.kill() } catch {}
      finish(reject, new Error(message))
    }
    const onAbort = () => interrupt('已取消')
    const timer = timeoutMs ? setTimeout(() => interrupt('CAD 处理超时'), timeoutMs) : null
    if (signal?.aborted) interrupt('已取消')
    else signal?.addEventListener('abort', onAbort, { once: true })
    if (stdinText != null) {
      child.stdin.on('error', () => {})
      child.stdin.end(stdinText, 'utf8')
    } else child.stdin.end()
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8') })
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8') })
    child.on('error', (error) => finish(reject, error))
    child.on('close', (code) => {
      const line = stdout.trim().split(/\r?\n/).filter(Boolean).at(-1) || ''
      try { finish(resolve, JSON.parse(line)) } catch {
        finish(reject, new Error(stderr.trim() || stdout.trim() || `cad_cli exited ${code}`))
      }
    })
  })
}
