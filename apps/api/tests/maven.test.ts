import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp } from '../src/app.js'

test('only public Maven release files and coordinates are accessible', async () => {
  const app = createApp()
  const path = 'cc/sirrus/demo/1/demo-1'
  const prefix = 'maven/releases/'
  const key = prefix + path + '.jar'
  const meta = { size: 3, uploaded: new Date(), httpEtag: '"abc"' }
  const env = { STORAGE: {
    head: async (id: string) => id === key ? meta : null,
    get: async (id: string) => id === key ? { ...meta, body: 'jar' } : null,
    list: async ({ prefix: actual }: { prefix: string }) => {
      assert.equal(actual, prefix)
      return { objects: [{ key, ...meta }, { key: prefix + path + '.pom', ...meta }, { key: key + '.sha256', ...meta }, { key: prefix + 'private/test/.env' }], truncated: false }
    },
  } as unknown as R2Bucket }
  const request = (file: string, init = {}) => app.request('/api/maven/releases/' + file, init, env)
  const jar = path + '.jar'
  assert.equal(await (await request(jar)).text(), 'jar')
  const head = await request(jar, { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(head.headers.get('content-length'), '3')
  assert.equal(await head.text(), '')
  assert.equal((await request(jar, { headers: { 'If-None-Match': '"abc"' } })).status, 304)
  assert.equal((await request(jar, { method: 'PUT' })).status, 404)
  assert.equal((await request('cc/sirrus/unknown.jar')).status, 404)
  assert.equal((await request(path + '.env')).status, 404)
  const index = await app.request('/api/maven/index', {}, env)
  assert.equal((await request('cc/sirrus/')).headers.get('location'), '/maven?dir=cc%2Fsirrus')
  const objects = [jar, path + '.pom', jar + '.sha256'].map(path => ({ path, size: 3, uploaded: meta.uploaded.toISOString() }))
  assert.deepEqual(await index.json(), { objects, entries: [{ group: 'cc.sirrus', artifact: 'demo', version: '1', path: path + '.pom', jar }], cursor: null })
})
