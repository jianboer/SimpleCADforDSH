import { deleteModel } from './delete-model.js'
/**
 * Same-origin CAD assets on the dsh webServer. Official plugin API, not a UI slot.
 */
import { randomUUID } from 'node:crypto'
import { createReadStream, existsSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { runCadCli } from './cli.js'
import { buildWorkspace3dTree, isPreviewable3d, listParts, resolveBrowsePath, safeJoin } from './model-files.js'

const DEFAULT_LIMITS = {
  upload: 64 * 1024 * 1024,
  json: 1024 * 1024,
}

const MIME = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.py': 'text/plain; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.step': 'application/octet-stream',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
}

function send(res, status, type, body) {
  if (res.destroyed) return
  res.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
  })
  res.end(body)
}

function sendJson(res, status, value) {
  send(res, status, 'application/json; charset=utf-8', `${JSON.stringify(value)}\n`)
}

function sendFile(res, filePath, type, downloadName) {
  const ctype = type || MIME[extname(filePath).toLowerCase()] || 'application/octet-stream'
  const stat = statSync(filePath)
  const headers = {
    'content-type': ctype,
    'content-length': stat.size,
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
  }
  if (downloadName) {
    const encoded = encodeURIComponent(downloadName)
    headers['content-disposition'] = `attachment; filename="${encoded}"; filename*=UTF-8''${encoded}`
  }
  res.writeHead(200, headers)
  if (res.req?.method === 'HEAD') return res.end()
  createReadStream(filePath).pipe(res)
}

function readBody(req, limitBytes) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let tooLarge = false
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limitBytes) {
        tooLarge = true
        chunks.length = 0
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (tooLarge) {
        const error = new Error('请求体过大')
        error.status = 413
        reject(error)
        return
      }
      resolve(Buffer.concat(chunks))
    })
    req.on('error', reject)
  })
}

function abortOnDisconnect(res) {
  const controller = new AbortController()
  res.on('close', () => {
    if (!res.writableEnded) controller.abort()
  })
  return controller.signal
}

function isGlb(buffer) {
  return buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'glTF' && buffer.readUInt32LE(4) === 2
}

function modelExists(modelsDir, name) {
  return listParts(modelsDir).names.includes(name)
}

export async function handleRequest(paths, req, res) {
  const { modelsDir, previewDir, pythonBin, cli, projectRoot, workerJob } = paths
  const limits = paths.limits || DEFAULT_LIMITS
  const url = new URL(req.url || '/', 'http://127.0.0.1')
  const path = url.pathname
  if (path === '/simplecadfordsh/design' && req.method === 'POST') {
    if (req.headers['content-type'] !== 'application/json' || req.headers['sec-fetch-site'] === 'cross-site')
      return sendJson(res, 403, { ok: false })
    try {
      const body = JSON.parse((await readBody(req, limits.json)).toString('utf8'))
      const result = await paths.design.execute(body, { signal: abortOnDisconnect(res) })
      return sendJson(res, result.ok ? 200 : 400, result)
    } catch (error) {
      return sendJson(res, error.status || 400, { ok: false, error: error.message })
    }
  }
  if (path === '/simplecadfordsh/activity') {
    return sendJson(res, 200, paths.activity.events)
  }
  const prefix = '/simplecadfordsh/assets/'
  if (path.startsWith(prefix)) {
    const assets = JSON.parse(readFileSync(join(previewDir, 'assets.json'), 'utf8'))
    const key = path.slice(prefix.length)
    if (!Object.hasOwn(assets, key)) return send(res, 404, 'text/plain', 'not found')
    return sendFile(res, join(previewDir, assets[key]), MIME[extname(key)])
  }
  if (path === '/simplecadfordsh' || path === '/simplecadfordsh/' || path === '/simplecadfordsh/view') {
    sendFile(res, join(previewDir, 'index.html'), 'text/html; charset=utf-8')
    return
  }
  if (path === '/simplecadfordsh/latest') {
    const file = join(modelsDir, '.simplecadfordsh-latest.json')
    if (!existsSync(file)) return sendJson(res, 200, { name: null })
    sendFile(res, file, 'application/json; charset=utf-8')
    return
  }
  if (path === '/simplecadfordsh/parts') {
    return sendJson(res, 200, listParts(modelsDir))
  }
  if (path === '/simplecadfordsh/modelsdir') {
    return sendJson(res, 200, { dir: String(modelsDir).replace(/\\/g, '/') })
  }
  if (path === '/simplecadfordsh/tree') {
    return sendJson(res, 200, { root: 'SimpleCADforDSH', tree: buildWorkspace3dTree(projectRoot) })
  }
  if (path === '/simplecadfordsh/ensure-glb') {
    const name = url.searchParams.get('name') || ''
    if (!name) return sendJson(res, 400, { ok: false, error: 'name required' })
    try {
      // Rebuild a missing/broken GLB through the warm build123d worker so a
      // one-off preview rebuild is seconds, not a ~14s cold import.
      const signal = abortOnDisconnect(res)
      const result = workerJob
        ? await workerJob({ cmd: 'preview', name }, { signal })
        : await runCadCli({ pythonBin, cli, cwd: projectRoot, args: ['preview', name], signal })
      sendJson(res, result.ok === false ? 400 : 200, result)
    } catch (error) {
      sendJson(res, 500, { ok: false, error: String(error.message || error) })
    }
    return
  }
  if (path === '/simplecadfordsh/params') {
    const name = url.searchParams.get('name') || ''
    try {
      const result = await runCadCli({ pythonBin, cli, cwd: projectRoot, args: ['params', name || 'loop_demo'] })
      sendJson(res, 200, result)
    } catch (error) {
      sendJson(res, 500, { ok: false, error: String(error.message || error) })
    }
    return
  }
  if (path === '/simplecadfordsh/apply' && req.method === 'POST') {
    try {
      const rawBody = await readBody(req, limits.json)
      const payload = JSON.parse(rawBody.toString('utf8'))
      const signal = abortOnDisconnect(res)
      const result = workerJob
        ? await workerJob({ cmd: 'apply', name: payload.name, params: payload.params || payload }, { signal })
        : await runCadCli({ pythonBin, cli, cwd: projectRoot, args: ['apply', '--json-stdin'], stdinText: rawBody.toString('utf8'), signal })
      sendJson(res, result.ok === false ? 400 : 200, result)
    } catch (error) {
      sendJson(res, error.status || 500, { ok: false, error: String(error.message || error) })
    }
    return
  }
  if (['/simplecadfordsh/import', '/simplecadfordsh/ref'].includes(path) &&
      /[\\/:]|^\.{1,2}$/.test(url.searchParams.get('name') || '')) {
    return sendJson(res, 400, { ok: false, error: 'Invalid part name' })
  }
  if (path === '/simplecadfordsh/import' && req.method === 'POST') {
    const name = (url.searchParams.get('name') || '').trim()
    const kind = (url.searchParams.get('kind') || '').toLowerCase()
    const srcPath = url.searchParams.get('path') || ''
    const overwrite = url.searchParams.get('overwrite') === '1'
    if (!name) return sendJson(res, 400, { ok: false, error: 'name required' })
    if (kind !== 'glb' && kind !== 'step') return sendJson(res, 400, { ok: false, error: 'kind must be glb or step' })
    try {
      if (!srcPath && modelExists(modelsDir, name) && !overwrite)
        return sendJson(res, 409, { ok: false, error: '同名零件已存在' })
      // `path` = a server-side workspace file to open; otherwise the POST
      // body holds the uploaded file bytes.
      const body = srcPath ? readFileSync(resolveBrowsePath(projectRoot, srcPath)) : await readBody(req, limits.upload)
      // A GLB is already renderable: copy it into models/ and open it. A
      // STEP/STP is imported (STEP -> GLB) so the viewer can show it.
      if (kind === 'glb') {
        if (!isGlb(body)) return sendJson(res, 400, { ok: false, error: '不是有效的 GLB 文件' })
        writeFileSync(join(modelsDir, `${name}.glb`), body)
        return sendJson(res, 200, { ok: true, name, imported: true })
      }
      const tmp = join(modelsDir, `.${randomUUID()}.step`)
      let result
      try {
        writeFileSync(tmp, body)
        const signal = abortOnDisconnect(res)
        result = workerJob
          ? await workerJob({ cmd: 'import', name, step: tmp }, { signal })
          : await runCadCli({ pythonBin, cli, cwd: projectRoot, args: ['import', '--name', name, tmp], signal })
      } finally {
        if (existsSync(tmp)) unlinkSync(tmp)
      }
      sendJson(res, result.ok === false ? 400 : 200, result)
    } catch (error) {
      sendJson(res, error.status || 500, { ok: false, error: String(error.message || error) })
    }
    return
  }
  if (path === '/simplecadfordsh/ref' && req.method === 'POST') {
    const name = (url.searchParams.get('name') || '').trim()
    const srcPath = url.searchParams.get('path') || ''
    if (!name) return sendJson(res, 400, { ok: false, error: 'name required' })
    try {
      // `path` = a server-side workspace file to use as the reference; otherwise
      // the POST body holds the uploaded image bytes (saved raw so the image is
      // exact, including alpha/transparency used by the mask extractor).
      const body = srcPath ? readFileSync(resolveBrowsePath(projectRoot, srcPath)) : await readBody(req, limits.upload)
      writeFileSync(join(modelsDir, `${name}.ref.png`), body)
      sendJson(res, 200, { ok: true, name, ref: `models/${name}.ref.png` })
    } catch (error) {
      sendJson(res, error.status || 500, { ok: false, error: String(error.message || error) })
    }
    return
  }
  if (path === '/simplecadfordsh/download') {
    const file = safeJoin(projectRoot, url.searchParams.get('path') || '')
    if (!file || !isPreviewable3d(file) || !statSync(file).isFile()) {
      return send(res, 404, 'text/plain; charset=utf-8', 'not found')
    }
    sendFile(res, file, undefined, basename(file))
    return
  }
  if (path === '/simplecadfordsh/delete-model' && req.method === 'POST') {
    if (req.headers['content-type'] !== 'application/json' || req.headers['sec-fetch-site'] === 'cross-site')
      return sendJson(res, 403, { ok: false })
    try {
      return sendJson(res, 200, deleteModel(modelsDir, url.searchParams.get('name')))
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: error.message })
    }
  }
  if (path === '/simplecadfordsh/delete' && req.method === 'POST') {
    const file = safeJoin(projectRoot, url.searchParams.get('path') || '')
    if (!file || !isPreviewable3d(file) || !statSync(file).isFile()) {
      return sendJson(res, 404, { ok: false, error: 'not found' })
    }
    try {
      unlinkSync(file)
      sendJson(res, 200, { ok: true })
    } catch (error) {
      sendJson(res, 500, { ok: false, error: String(error.message || error) })
    }
    return
  }
  if (path.startsWith('/simplecadfordsh/models/')) {
    const rel = decodeURIComponent(path.slice('/simplecadfordsh/models/'.length))
    const file = safeJoin(modelsDir, rel)
    if (!file || !statSync(file).isFile()) {
      return send(res, 404, 'text/plain', 'not found')
    }
    return sendFile(res, file)
  }
  send(res, 404, 'text/plain', 'not found')
}

export function attachCadRoutes(ctx, paths) {
  const web = ctx.webServer
  if (!web) return
  ctx.effect(() => web.register({
    kind: 'prefix',
    path: '/simplecadfordsh',
    handler: (req, res) => handleRequest(paths, req, res),
  }), 'simplecadfordsh: routes')
}
