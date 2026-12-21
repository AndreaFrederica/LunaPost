import assert from 'node:assert/strict'
import test from 'node:test'
import { projectSchema } from '@andrea/contracts'
import { createApp } from '../src/app.js'
import { createJwt, MemoryAccountStore } from '../src/auth.js'
import { projectExample } from '../src/docs/guides.js'

test('public Maven grants are exact, revocable, project-scoped and immutable', async () => {
  const store = new MemoryAccountStore()
  const app = createApp({ authStore: store })
  const objects = new Map<string, Uint8Array>()
  const head = async (key: string) => {
    const data = objects.get(key)
    return data && { key, size: data.length, etag: 'test', httpEtag: 'test', uploaded: new Date() }
  }
  const env = { JWT_SECRET: 'test-only', STORAGE: {
    head,
    get: async (key: string) => {
      const data = objects.get(key)
      return data && { ...await head(key), body: new Response(data).body, arrayBuffer: async () => data.buffer }
    },
    put: async (key: string, data: BodyInit, opts: R2PutOptions) => {
      assert.ok(opts.onlyIf)
      if ('etagDoesNotMatch' in opts.onlyIf && objects.has(key)) return null
      objects.set(key, new Uint8Array(await new Response(data).arrayBuffer()))
      return head(key)
    },
    list: async ({ prefix }: { prefix: string }) => ({
      objects: await Promise.all([...objects.keys()].filter(k => k.startsWith(prefix)).map(head)), truncated: false,
    }),
  } as unknown as R2Bucket }
  const project = projectSchema.parse(projectExample)
  await store.saveStoredProject(project)
  const second = { ...project, slug: 'second-mod', id: 'second-mod' }
  await store.saveStoredProject(second)
  const auth = async (role: 'admin' | 'developer') => {
    const account = { id: role, role, email: role + '@example.org', passwordHash: '', createdAt: new Date().toISOString(), verifiedAt: null }
    await store.createAccount(account)
    return 'Bearer ' + await createJwt({ sub: role, email: account.email, role }, env.JWT_SECRET)
  }
  const admin = await auth('admin')
  const developer = await auth('developer')
  await store.setProjectMember(project.id, 'developer', 'owner')
  const bind = (Authorization: string, projectSlug: string | null) => app.request('/api/v1/admin/maven/bindings', {
    method: 'PUT', headers: { Authorization }, body: JSON.stringify({ group: 'test.luna', artifact: 'demo', projectSlug }),
  }, env)
  const issue = async (scope: string) => {
    const result = await app.request('/api/v1/projects/example-mod/publish-tokens', {
      method: 'POST', headers: { Authorization: developer }, body: JSON.stringify({ name: 'CI', scopes: [scope] }),
    }, env)
    assert.equal(result.status, 201)
    return await result.json() as { token: string; tokenInfo: { id: string } }
  }
  const key = await issue('maven:publish')
  const root = '/api/maven/releases/test/luna/'
  const put = (path: string, body: string, Authorization = 'Basic ' + btoa('lunapost:' + key.token)) =>
    app.request(root + path, { method: 'PUT', headers: { Authorization, 'Content-Length': String(body.length) }, body }, env)
  const jar = 'demo/1/demo-1.jar'
  const patch = (path: string, authorization: string, body: object) =>
    app.request(path, { method: 'PATCH', headers: { Authorization: authorization }, body: JSON.stringify(body) }, env)
  const projectPath = '/api/v1/projects/example-mod/publish-tokens/' + key.tokenInfo.id
  const accountPath = '/api/v1/account/api-keys'
  const created = await app.request(accountPath, { method: 'POST', headers: { Authorization: developer },
    body: JSON.stringify({ name: 'GitHub', scopes: ['read'] }) }, env)
  const legacy = await created.json() as { token: string; apiKey: { id: string } }
  const editPath = accountPath + '/' + legacy.apiKey.id
  const change = { name: 'Mod CI', scopes: ['read', 'maven:publish'], projectSlug: project.slug }
  const bearer = 'Bearer ' + legacy.token
  assert.equal((await patch(editPath, bearer, change)).status, 403)
  assert.equal((await patch(editPath, admin, change)).status, 404)
  assert.equal((await patch(editPath, developer, { ...change, projectSlug: '' })).status, 400)
  assert.equal((await patch(editPath, developer, change)).status, 200)
  assert.equal((await bind(developer, project.slug)).status, 403)
  assert.equal((await put(jar, 'abc')).status, 403)
  assert.equal((await bind(admin, project.slug)).status, 200)
  assert.equal((await put(jar, 'abc', 'Bearer ' + (await issue('release:write')).token)).status, 403)
  assert.equal((await put('other/1/other-1.jar', 'abc')).status, 403)
  const multi = { name: 'CI', scopes: ['maven:publish', 'release:write'], projectSlugs: [project.slug, second.slug] }
  assert.equal((await patch(editPath, developer, multi)).status, 400)
  await store.setProjectMember(second.id, 'developer', 'owner')
  assert.equal((await patch(editPath, developer, multi)).status, 200)
  assert.equal((await patch(editPath, developer, { ...multi, projectSlugs: [] })).status, 400)
  assert.equal((await app.request('/api/v1/admin/maven/bindings', {
    method: 'PUT', headers: { Authorization: admin },
    body: JSON.stringify({ group: 'test.luna', artifact: 'second', projectSlug: second.slug }),
  }, env)).status, 200)
  const secondJar = 'second/1/second-1.jar'
  assert.equal((await put(secondJar, 'abc')).status, 403)
  assert.equal((await put(secondJar, 'abc', bearer)).status, 201)
  assert.equal((await put(jar, 'abc', bearer)).status, 201)
  assert.equal((await patch(editPath, developer, change)).status, 200)
  assert.equal((await put(secondJar, 'abc', bearer)).status, 403)
  assert.equal((await patch(editPath, developer, { name: 'GitHub', scopes: ['read'] })).status, 200)
  assert.equal((await put(jar, 'abc', bearer)).status, 403)
  assert.equal((await patch(projectPath, developer, { name: 'CI', scopes: ['release:write'] })).status, 200)
  assert.equal((await put(jar, 'abc')).status, 403)
  assert.equal((await patch(projectPath, developer, { name: 'CI', scopes: ['maven:publish'] })).status, 200)
  assert.equal((await put(jar, 'abc')).status, 204)
  assert.equal((await put(jar, 'xyz')).status, 409)
  assert.equal((await put(jar + '.sha1', 'bad')).status, 422)
  assert.equal((await put(jar + '.sha1', 'a9993e364706816aba3e25717850c26c9cd0d89d')).status, 201)
  const pom = 'demo/1/demo-1.pom'
  assert.equal((await put(pom, '<project/>')).status, 422)
  assert.equal((await put(pom, '<project><groupId>test.luna</groupId><artifactId>demo</artifactId><version>1</version></project>')).status, 201)
  assert.match(await (await app.request(root + 'demo/maven-metadata.xml', {}, env)).text(), /<version>1<\/version>/)
  assert.equal((await bind(admin, null)).status, 200)
  assert.equal((await put(jar, 'abc')).status, 403)
  await bind(admin, project.slug)
  await store.revokeProjectPublishToken(project.slug, key.tokenInfo.id)
  assert.equal((await patch(projectPath, developer, { name: 'CI', scopes: ['maven:publish'] })).status, 404)
  assert.equal((await put(jar, 'abc')).status, 401)

  const auto = { name: 'CI', scopes: ['project:create', 'project:write', 'project:auto-grant', 'release:write'], projectSlugs: [] }
  assert.equal((await patch(editPath, developer, auto)).status, 200)
  const save = (item: typeof project, create = false) => app.request('/api/v1/admin/projects' + (create ? '' : '/' + item.slug), {
    method: create ? 'POST' : 'PUT', headers: { Authorization: bearer }, body: JSON.stringify(item),
  }, env)
  assert.equal((await save(project)).status, 403)
  const fresh = { ...project, id: 'fresh-mod', slug: 'fresh-mod', versions: [] }
  const result = await save(fresh, true)
  assert.equal(result.status, 201)
  assert.equal((await result.json() as { granted: boolean }).granted, true)
  assert.equal((await save(fresh)).status, 200)
  assert.equal((await save(project)).status, 403)
})
