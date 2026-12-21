import assert from 'node:assert/strict'
import test from 'node:test'
import { MemoryAccountStore, hashApiKey, createJwt } from '../src/auth.js'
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


test('developer Maven resolves only listed approved artifacts with a live read key', async () => {
  const store = new MemoryAccountStore()
  const app = createApp({ authStore: store })
  const createdAt = new Date().toISOString()
  for (const role of ['developer', 'user'] as const) {
    await store.createAccount({ id: role, email: role + '@example.org', role, passwordHash: '', verifiedAt: null, createdAt })
    await store.createApiKey({ id: role, name: role, accountId: role, scopes: ['read'], keyHash: await hashApiKey(role), createdAt, revokedAt: null })
  }
  const url = 'https://cdn.example.org/test.jar'
  const file = { id: 'main', name: 'test.jar', primary: true, sources: [{ id: 'src', kind: 'managed', url }] }
  const targets = { loaders: ['fabric'], gameVersions: ['1.20.1'] }
  const version = { ...targets, id: 'v', version: '1.2', type: 'release', files: [
    file, { ...file, id: 'extra', name: 'archive.zip', primary: false }, { ...file, id: 'hidden', reviewStatus: 'pending' },
  ] }
  const project = { ...targets, id: 'demo', slug: 'demo', type: 'mod', title: 'Demo', description: '',
    versions: [version, { ...version, id: 'draft', version: '2', status: 'draft', files: [{ ...file, id: 'draft-file' }] }] }
  const env = { CATALOG_JSON: JSON.stringify({ schemaVersion: 1, generatedAt: createdAt, catalogRevision: 'test', projects: [project] }) }
  const request = (path: string, Authorization = 'Bearer developer', method = 'GET') =>
    app.request('/api/maven/lunapost/' + path, { method, headers: { Authorization } }, env)
  const browse = (Cookie = '') => app.request('/api/v1/account/maven-index', { headers: { Cookie } }, { ...env, JWT_SECRET: 'fixture' })
  const session = async (role: 'developer' | 'user') => 'mp_access=' + await createJwt({ sub: role, role, email: role + '@example.org' }, 'fixture')
  assert.equal((await browse()).status, 401)
  assert.equal((await browse(await session('user'))).status, 403)
  const responseIndex = await browse(await session('developer'))
  assert.equal(responseIndex.headers.get('cache-control'), 'private, no-store')
  const browser = await responseIndex.json() as { entries: unknown[]; objects: { path: string }[] }
  assert.equal(browser.entries.length, 1)
  assert.equal(browser.objects.length, 3)
  assert.ok(browser.objects.some(o => o.path.endsWith('.zip')))
  assert.equal((await app.request('/api/maven/lunapost/index.json', { headers: { Cookie: await session('developer') } }, env)).status, 401)
  const base = 'cc/sirrus/lunapost/demo/'
  const jar = base + '1.2/demo-1.2.jar'
  assert.equal((await request(jar, '')).status, 401)
  assert.equal((await request(jar, 'Bearer user')).status, 403)
  const index = await request('index.json')
  assert.equal(index.headers.get('cache-control'), 'private, no-store')
  const entries = await index.json() as { coordinate: string; path: string }[]
  assert.equal(entries.length, 2)
  assert.match(entries[1].coordinate, /@zip$/)
  assert.equal((await request(entries[1].path)).status, 302)
  assert.match(await (await request(base + 'maven-metadata.xml')).text(), /<latest>1.2<\/latest>/)
  assert.match(await (await request(base + '1.2/demo-1.2.pom')).text(), /<packaging>jar/)
  const response = await request(jar, 'Basic ' + btoa('lunapost:developer'), 'HEAD')
  assert.equal(response.headers.get('location'), url)
  await store.revokeApiKey('developer', 'developer')
  assert.equal((await request(jar)).status, 401)
})
