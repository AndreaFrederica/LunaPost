import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp } from '../src/app.js'
import { hashPassword, MemoryAccountStore } from '../src/auth.js'

test('Ygg upstreams authenticate and forward join/hasJoined requests', async () => {
  const store = new MemoryAccountStore()
  await store.setAppSetting('site_settings', JSON.stringify({ ygg: { enabled: true, allowLocalAccounts: false, upstreams: [{ id: 'little', name: 'LittleSkin', baseUrl: 'https://upstream.test/ygg', enabled: true, priority: 1 }] } }))
  const app = createApp({ authStore: store })
  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string; body?: any }> = []
  globalThis.fetch = (async (input, init) => {
    const url = String(input); const body = init?.body ? JSON.parse(String(init.body)) : undefined; calls.push({ url, body })
    if (url.endsWith('/authserver/authenticate')) return new Response(JSON.stringify({ accessToken: 'upstream-token', clientToken: 'client-token', selectedProfile: { id: 'abc-def', name: 'Steve', properties: [] }, availableProfiles: [{ id: 'abc-def', name: 'Steve', properties: [] }] }), { status: 200 })
    if (url.endsWith('/session/minecraft/join')) return new Response(null, { status: 204 })
    if (url.includes('/session/minecraft/hasJoined?')) return new Response(JSON.stringify({ id: 'abc-def', name: 'Steve', properties: [] }), { status: 200 })
    return new Response(null, { status: 404 })
  }) as typeof fetch
  try {
    const env = { JWT_SECRET: 'ygg-test-secret' }
    const auth = await app.request('/api/ygg/authserver/authenticate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'Steve', password: 'password' }) }, env)
    assert.equal(auth.status, 200)
    const authenticated = await auth.json() as { accessToken: string; selectedProfile: { id: string } }
    assert.notEqual(authenticated.accessToken, 'upstream-token')
    const join = await app.request('/api/ygg/sessionserver/session/minecraft/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accessToken: authenticated.accessToken, selectedProfile: authenticated.selectedProfile.id, serverId: 'server-hash' }) }, env)
    assert.equal(join.status, 204)
    const hasJoined = await app.request('/api/ygg/sessionserver/session/minecraft/hasJoined?username=Steve&serverId=server-hash', {}, env)
    assert.equal(hasJoined.status, 200)
    assert.ok(calls.some(item => item.url === 'https://upstream.test/ygg/sessionserver/session/minecraft/join'))
    assert.equal(calls.find((item) => item.url.endsWith('/session/minecraft/join'))?.body.accessToken, 'upstream-token')
  } finally { globalThis.fetch = originalFetch }
})

test('Ygg server config exposes the authlib-injector metadata URL', async () => {
  const app = createApp({ authStore: new MemoryAccountStore() })
  const response = await app.request('https://example.test/api/ygg/server-config', {}, { JWT_SECRET: 'ygg-test-secret' })
  assert.equal(response.status, 200)
  const payload = await response.json() as any
  assert.equal(payload.metadataUrl, 'https://example.test/api/ygg/')
  assert.equal(payload.authlibInjector.javaAgent, '-javaagent:authlib-injector.jar=https://example.test/api/ygg/')
  assert.equal(payload.serverProperties['online-mode'], 'true')
})

test('local game login, refresh, join and profile work relative to both injector roots', async () => {
  const store = new MemoryAccountStore()
  const password = crypto.randomUUID()
  await store.createAccount({ id: crypto.randomUUID(), email: 'steve@example.test', role: 'user',
    verifiedAt: null, createdAt: new Date().toISOString(), passwordHash: await hashPassword(password) })
  const app = createApp({ authStore: store })
  const env = { JWT_SECRET: crypto.randomUUID() }
  for (const base of ['/api/ygg', '/api/ygg/meta']) {
    for (const suffix of ['', '/']) {
      const response = await app.request(base + suffix, {}, env)
      assert.equal(response.status, 200)
      assert.equal((await response.json() as any).meta.serverName, 'LunaPost')
    }
    const post = (path: string, body: object) => app.request(base + '/' + path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }, env)
    const auth = await post('authserver/authenticate', { username: 'steve@example.test', password, clientToken: 'test' })
    assert.equal(auth.status, 200)
    const initial = await auth.json() as any
    const now = Date.now()
    const realNow = Date.now
    Date.now = () => now + 3601_000
    try {
      assert.equal((await post('authserver/validate', initial)).status, 403)
      assert.equal((await post('sessionserver/session/minecraft/join', { accessToken: initial.accessToken, serverId: 'late' })).status, 403)
      assert.equal((await post('authserver/refresh', { ...initial, clientToken: 'different' })).status, 403)
      const refreshed = await post('authserver/refresh', { accessToken: initial.accessToken, clientToken: initial.clientToken })
      assert.equal(refreshed.status, 200)
      const { accessToken, selectedProfile } = await refreshed.json() as any
      assert.equal((await post('authserver/validate', { accessToken })).status, 204)
      const serverId = crypto.randomUUID()
      assert.equal((await post('sessionserver/session/minecraft/join', { accessToken, selectedProfile: selectedProfile.id, serverId })).status, 204)
      const result = await app.request(base + '/sessionserver/session/minecraft/hasJoined?username=steve&serverId=' + serverId, {}, env)
      assert.equal(result.status, 200)
      assert.equal((await result.json() as any).id, selectedProfile.id)
      assert.equal((await app.request(base + '/sessionserver/session/minecraft/profile/' + selectedProfile.id, {}, env)).status, 200)
      assert.equal((await post('authserver/refresh', initial)).status, 403)
      Date.now = () => now + 32 * 86400_000
      assert.equal((await post('authserver/refresh', { accessToken })).status, 403)
    } finally { Date.now = realNow }
  }
})

test('injector user, profile, client token and local signout follow the API contract', async () => {
  const store = new MemoryAccountStore()
  const password = crypto.randomUUID()
  const username = 'alex@example.test'
  await store.createAccount({ id: crypto.randomUUID(), email: username, role: 'user',
    verifiedAt: null, createdAt: new Date().toISOString(), passwordHash: await hashPassword(password) })
  const app = createApp({ authStore: store })
  const env = { JWT_SECRET: crypto.randomUUID() }
  const post = (path: string, body: object) => app.request('/api/ygg/' + path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }, env)
  const auth = async (requestUser = false) => (await post('authserver/authenticate', { username, password, requestUser })).json() as Promise<any>
  const a = await auth(true)
  const b = await auth()
  assert.match(a.user.id, /^[a-f0-9]{32}$/)
  assert.match(a.clientToken, /^[a-f0-9]{32}$/)
  assert.equal(b.user, undefined)
  assert.equal((await post('authserver/validate', { accessToken: a.accessToken, clientToken: b.clientToken })).status, 403)
  assert.equal((await post('authserver/refresh', a)).status, 403)
  assert.equal((await post('authserver/validate', a)).status, 204)
  assert.equal((await post('sessionserver/session/minecraft/join', { accessToken: a.accessToken, serverId: 'test' })).status, 403)
  const missing = await app.request('/api/ygg/sessionserver/session/minecraft/profile/00000000000000000000000000000000', {}, env)
  assert.equal(missing.status, 204)
  assert.deepEqual(await (await post('api/profiles/minecraft', ['alex'])).json(), [{ id: a.selectedProfile.id, name: 'alex' }])
  assert.equal((await post('authserver/signout', { username, password })).status, 204)
  for (const session of [a, b]) assert.equal((await post('authserver/validate', session)).status, 403)
  assert.equal((await post('authserver/validate', await auth())).status, 204)
})
