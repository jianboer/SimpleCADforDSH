import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { handleRequest } from '../host/routes.js'

const GLB = Buffer.concat([Buffer.from('glTF'), Buffer.from([2, 0, 0, 0]), Buffer.alloc(12)])

async function makeServer(t, overrides = {}) {
  const root = mkdtempSync(join(tmpdir(), 'sc-routes-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const modelsDir = join(root, 'models')
  const previewDir = join(root, 'viewer')
  mkdirSync(modelsDir)
  mkdirSync(previewDir)
  writeFileSync(join(previewDir, 'assets.json'), JSON.stringify({ 'workbench.js': 'workbench.js' }))
  writeFileSync(join(previewDir, 'index.html'), '<!doctype html>')
  const paths = {
    modelsDir,
    previewDir,
    projectRoot: root,
    pythonBin: 'python',
    cli: 'cad_cli.py',
    activity: { events: [] },
    design: { execute: async () => ({ ok: true }) },
    workerJob: async (job) => ({ ok: true, name: job.name }),
    ...overrides,
  }
  const server = createServer((req, res) => {
    handleRequest(paths, req, res).catch((error) => {
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: false, error: String(error) }))
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => {
    server.closeAllConnections()
    server.close(resolve)
  }))
  return { root, modelsDir, paths, base: `http://127.0.0.1:${server.address().port}/simplecadfordsh` }
}

test('blocks workspace escape and invalid model deletes', async (t) => {
  const { root, modelsDir, base } = await makeServer(t)
  writeFileSync(join(root, 'secret.step'), 'secret')
  writeFileSync(join(modelsDir, 'part.step'), 'part')
  for (const rel of ['../secret.step', '../../secret.step']) {
    const download = await fetch(`${base}/download?path=${encodeURIComponent(rel)}`)
    assert.equal(download.status, 404)
    const removal = await fetch(`${base}/delete?path=${encodeURIComponent(rel)}`, { method: 'POST' })
    assert.equal(removal.status, 404)
  }
  const escaped = await fetch(`${base}/models/..%2F..%2Fsecret.step`)
  assert.equal(escaped.status, 404)
  const badName = await fetch(`${base}/delete-model?name=${encodeURIComponent('../part')}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
  })
  assert.equal(badName.status, 400)
  assert.ok(existsSync(join(root, 'secret.step')))
  assert.ok(existsSync(join(modelsDir, 'part.step')))
})

test('validates uploads and protects existing models from overwrite', async (t) => {
  const { modelsDir, base } = await makeServer(t)
  const badGlb = await fetch(`${base}/import?name=bad&kind=glb`, { method: 'POST', body: Buffer.from('not a glb') })
  assert.equal(badGlb.status, 400)
  assert.equal(existsSync(join(modelsDir, 'bad.glb')), false)

  const badKind = await fetch(`${base}/import?name=bad&kind=zip`, { method: 'POST', body: GLB })
  assert.equal(badKind.status, 400)

  const created = await fetch(`${base}/import?name=good&kind=glb`, { method: 'POST', body: GLB })
  assert.equal(created.status, 200)
  assert.deepEqual(readFileSync(join(modelsDir, 'good.glb')), GLB)

  const changed = Buffer.concat([GLB, Buffer.from('changed')])
  const conflict = await fetch(`${base}/import?name=good&kind=glb`, { method: 'POST', body: changed })
  assert.equal(conflict.status, 409)
  assert.deepEqual(readFileSync(join(modelsDir, 'good.glb')), GLB)

  const replaced = await fetch(`${base}/import?name=good&kind=glb&overwrite=1`, { method: 'POST', body: changed })
  assert.equal(replaced.status, 200)
  assert.deepEqual(readFileSync(join(modelsDir, 'good.glb')), changed)

  const badRefName = await fetch(`${base}/ref?name=../os`, { method: 'POST', body: Buffer.from('x') })
  assert.equal(badRefName.status, 400)
})

test('rejects oversized upload and JSON bodies', async (t) => {
  const { base } = await makeServer(t, { limits: { upload: 8, json: 8 } })
  const upload = await fetch(`${base}/import?name=big&kind=glb`, { method: 'POST', body: GLB })
  assert.equal(upload.status, 413)
  const json = await fetch(`${base}/apply`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'a', params: {} }),
  })
  assert.equal(json.status, 413)
})

test('aborts the in-flight worker job when the client disconnects', async (t) => {
  let markAborted
  const aborted = new Promise((resolve) => { markAborted = resolve })
  const { base } = await makeServer(t, {
    workerJob: (job, options) => new Promise((resolve, reject) => {
      options?.signal?.addEventListener('abort', () => {
        markAborted()
        reject(new Error('已取消'))
      }, { once: true })
    }),
  })
  const controller = new AbortController()
  const pending = fetch(`${base}/apply`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'plate', params: {} }),
    signal: controller.signal,
  }).catch(() => {})
  await new Promise((resolve) => setTimeout(resolve, 100))
  controller.abort()
  await pending
  await Promise.race([
    aborted,
    new Promise((_, reject) => setTimeout(() => reject(new Error('worker job was not aborted')), 2000)),
  ])
})

test('delegates STEP import to the worker and cleans up the temp file', async (t) => {
  const jobs = []
  const { modelsDir, base } = await makeServer(t, {
    workerJob: async (job) => { jobs.push(job); return { ok: true, name: job.name } },
  })
  const res = await fetch(`${base}/import?name=part&kind=step`, { method: 'POST', body: 'ISO-10303-21;' })
  assert.equal(res.status, 200)
  assert.equal(jobs.length, 1)
  assert.equal(jobs[0].cmd, 'import')
  assert.equal(jobs[0].name, 'part')
  assert.equal(existsSync(jobs[0].step), false)
  assert.deepEqual(readdirSync(modelsDir), [])

  const ensure = await fetch(`${base}/ensure-glb?name=part`)
  assert.equal(ensure.status, 200)
  assert.equal(jobs.at(-1).cmd, 'preview')
})
