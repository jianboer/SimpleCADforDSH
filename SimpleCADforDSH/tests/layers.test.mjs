import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { createCommands } from '../server/services/commands.ts'
import { indexFaces } from '../client/viewport/face-index.js'
import { frameObject, projectCamera } from '../client/viewport/camera.js'

test('model edits retain revision, selection and cancellation through dispatch', async () => {
  const signal = new AbortController().signal
  const feature = { type: 'fillet', params: { edges: [3], radius: 2 } }
  const job = { cmd: 'model', action: 'add', name: 'plate', revision: 'r1', feature }
  const worker = createCommands(async (command, options) => ({ command, options }), assert.fail)
  assert.deepEqual(await worker.execute(job, signal), { command: job, options: { signal } })
  const fallback = createCommands(undefined, async (args, token, body) => ({ args, token, body }))
  const call = await fallback.execute(job, signal)
  assert.deepEqual(JSON.parse(call.body), job)
  assert.equal(call.token, signal)
  assert.deepEqual(call.args, ['model', '--action', 'add', '--name', 'plate', '--json-stdin'])
})

test('viewport keeps face mapping, area and framing across projection changes', () => {
  const scene = new THREE.Scene()
  const model = new THREE.Mesh(new THREE.BoxGeometry(2, 4, 6))
  scene.add(model)
  scene.updateMatrixWorld(true)
  const ranges = Array.from({ length: 6 }, (_, id) => ({ id, start: id * 2, count: 2 }))
  const index = indexFaces(model, { ranges })
  assert.deepEqual([...index.triangles], [0,0,1,1,2,2,3,3,4,4,5,5])
  assert.equal(index.faces.reduce((sum, f) => sum + f.area, 0), 88)
  const camera = new THREE.PerspectiveCamera(45, 2)
  const controls = { target: new THREE.Vector3() }
  const frame = frameObject(model, scene, camera, controls)
  assert.ok(frame.partCenter.equals(controls.target))
  const ortho = new THREE.OrthographicCamera()
  assert.equal(projectCamera(camera, ortho, controls, false), camera)
  assert.equal(projectCamera(camera, ortho, controls, true), ortho)
  assert.ok(ortho.position.equals(camera.position))
  assert.equal(ortho.right / ortho.top, camera.aspect)
})
