import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createCadWorker } from '../server/worker/worker.js'

const fixture = fileURLToPath(new URL('./fixtures/worker-echo.mjs', import.meta.url))

function makeWorker(t, timeoutMs = 5000) {
  const worker = createCadWorker({ pythonBin: process.execPath, cli: fixture, cwd: process.cwd(), timeoutMs })
  t.after(() => worker.close())
  return worker
}

test('serves queued jobs through one worker process', async (t) => {
  const worker = makeWorker(t)
  const [first, second] = await Promise.all([worker.job({ n: 1 }), worker.job({ n: 2 })])
  assert.equal(first.echo.n, 1)
  assert.equal(second.echo.n, 2)
  assert.equal(first.pid, second.pid)
})

test('aborting queued and running jobs cancels them and respawns the next', async (t) => {
  const worker = makeWorker(t)
  const slowController = new AbortController()
  const slow = worker.job({ delay: 2000 }, { signal: slowController.signal })
  const queuedController = new AbortController()
  const queued = worker.job({ n: 3 }, { signal: queuedController.signal })
  queuedController.abort()
  slowController.abort()
  await assert.rejects(queued, /已取消/)
  await assert.rejects(slow, /已取消/)
  const fresh = await worker.job({ n: 4 })
  assert.equal(fresh.echo.n, 4)
})

test('a crashing worker rejects the in-flight job promptly and respawns', async (t) => {
  const worker = makeWorker(t)
  const started = Date.now()
  await assert.rejects(worker.job({ crash: true }), /已退出/)
  assert.ok(Date.now() - started < 1000)
  const next = await worker.job({ n: 5 })
  assert.equal(next.echo.n, 5)
})

test('a slow job times out and the next job still works', async (t) => {
  const worker = makeWorker(t, 80)
  await assert.rejects(worker.job({ delay: 2000 }), /超时/)
  const next = await worker.job({ n: 6 }, { timeoutMs: 5000 })
  assert.equal(next.echo.n, 6)
})

test('replaces a stale kernel between jobs and reuses the new process', async t => {
  let revision = 'v1'
  const worker = createCadWorker({
    pythonBin: process.execPath, cli: fixture, cwd: process.cwd(),
    version: () => revision,
  })
  t.after(() => worker.close())
  worker.warm()
  const before = await worker.job({ n: 1 })
  const running = worker.job({ delay: 50 })
  await new Promise(resolve => setImmediate(resolve))
  revision = 'v2'
  const next = worker.job({ n: 2 })
  assert.equal((await running).pid, before.pid)
  const after = await next
  assert.notEqual(after.pid, before.pid)
  assert.equal((await worker.job({ n: 3 })).pid, after.pid)
})
