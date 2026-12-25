import { spawn } from 'node:child_process'

function cancelError() {
  const error = new Error('已取消')
  error.code = 'ABORT_ERR'
  return error
}

// Persistent build123d worker: `import build123d` costs ~14s per process, so
// jobs are queued onto one long-lived child and answered as NDJSON lines.
// Aborting kills that child (and clears it) so the next job respawns cleanly.
export function createCadWorker({ pythonBin, cli, cwd, timeoutMs = 180000, spawnImpl = spawn }) {
  let child = null
  let tail = Promise.resolve()

  function spawnChild() {
    child = spawnImpl(pythonBin, [cli, 'worker'], {
      cwd,
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    child.stderr.on('data', () => {})
    child.stdin.on('error', () => {})
    return child
  }

  function run(job, options) {
    return new Promise((resolve, reject) => {
      if (options?.signal?.aborted) {
        reject(cancelError())
        return
      }
      let current = child
      if (!current || current.exitCode !== null) current = spawnChild()
      let buf = ''
      let settled = false
      const limit = options?.timeoutMs || timeoutMs
      let timer = null

      const cleanup = () => {
        clearTimeout(timer)
        options?.signal?.removeEventListener('abort', onAbort)
        current.stdout.removeListener('data', onData)
        current.removeListener('close', onClose)
        current.removeListener('error', onError)
      }
      const finish = (fn, value) => {
        if (settled) return
        settled = true
        cleanup()
        fn(value)
      }
      const abandon = (message) => {
        if (current === child) {
          try { current.kill() } catch {}
          child = null
        }
        finish(reject, new Error(message))
      }
      const onAbort = () => abandon('已取消')
      const onClose = () => {
        if (current === child) child = null
        finish(reject, new Error('build123d worker 已退出'))
      }
      const onError = (error) => {
        if (current === child) child = null
        finish(reject, error)
      }
      const onData = (chunk) => {
        buf += chunk.toString('utf8')
        const nl = buf.indexOf('\n')
        if (nl < 0) return
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        try {
          finish(resolve, JSON.parse(line))
        } catch {
          finish(reject, new Error('build123d worker 返回了无效结果'))
        }
      }

      timer = setTimeout(() => abandon('build123d worker 超时'), limit)
      options?.signal?.addEventListener('abort', onAbort, { once: true })
      current.stdout.on('data', onData)
      current.on('close', onClose)
      current.on('error', onError)
      current.stdin.write(JSON.stringify(job) + '\n')
    })
  }

  function job(payload, options) {
    const execute = () => (options?.signal?.aborted ? Promise.reject(cancelError()) : run(payload, options))
    const pending = tail.then(execute, execute)
    tail = pending.catch(() => {})
    return pending
  }

  function warm() {
    if (!child || child.exitCode !== null) spawnChild()
  }

  function close() {
    if (!child) return
    try { child.kill() } catch {}
    child = null
  }

  return { job, warm, close }
}
