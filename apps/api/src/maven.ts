import type { Hono } from 'hono'
import type { AppEnv } from './app.js'

const prefix = 'maven/releases/'
const root = '/api/maven/releases/'
const segment = /^[a-zA-Z0-9_][a-zA-Z0-9_.+-]{0,179}$/
const file = /\.(jar|pom|module|xml|aar|zip)(\.asc)?(\.(sha1|sha256|sha512|md5))?$/

export function registerMaven(app: Hono<AppEnv>) {
  app.get('/api/maven/index', async c => {
    const bucket = c.env.STORAGE
    if (!bucket) return c.json({ error: 'R2 unavailable' }, 503)
    const cursor = c.req.query('cursor')
    const page = await bucket.list({ prefix, cursor, limit: 500 })
    const files = new Set(page.objects.map(item => item.key))
    const objects = page.objects.flatMap(obj => {
      const path = obj.key.slice(prefix.length)
      const parts = path.split('/')
      if (parts.length < 3 || !parts.every(p => segment.test(p)) || !file.test(path)) return []
      return [{ path, size: obj.size, uploaded: obj.uploaded }]
    })
    const entries = []
    for (const obj of page.objects) {
      const parts = obj.key.slice(prefix.length).split('/')
      if (parts.length < 4 || !parts.every(p => segment.test(p))) continue
      const [artifact, version, name] = parts.slice(-3)
      if (name !== artifact + '-' + version + '.pom') continue
      const binary = obj.key.slice(0, -4) + '.jar'
      const hasJar = files.has(binary) || (cursor && binary < page.objects[0].key && await bucket.head(binary))
      entries.push({ jar: hasJar ? binary.slice(prefix.length) : undefined, group: parts.slice(0, -3).join('.'), artifact, version, path: parts.join('/') })
    }
    return c.json({ entries, objects, cursor: page.truncated ? page.cursor : null }, 200, { 'Cache-Control': 'public, max-age=60' })
  })

  app.get(root + '*', async c => {
    const bucket = c.env.STORAGE
    if (!bucket) return c.body(null, 503)
    let path: string
    try { path = decodeURIComponent(c.req.path.slice(root.length)) } catch { return c.notFound() }
    if (path === '' || path.endsWith('/')) {
      const folder = path.slice(0, -1)
      if (folder && !folder.split('/').every(p => segment.test(p))) return c.notFound()
      return c.redirect('/maven?dir=' + encodeURIComponent(folder))
    }
    const parts = path.split('/')
    if (parts.length < 3 || !parts.every(p => segment.test(p)) || !file.test(path)) return c.notFound()
    const key = prefix + path
    const item = c.req.method === 'HEAD' ? await bucket.head(key) : await bucket.get(key)
    if (!item) return c.notFound()
    const headers = new Headers({
      'Content-Type': /\.(pom|xml)$/.test(path) ? 'application/xml' : 'application/octet-stream',
      'Content-Length': String(item.size), ETag: item.httpEtag,
      'Last-Modified': item.uploaded.toUTCString(),
      'Cache-Control': path.includes('/maven-metadata.xml') ? 'public, max-age=60' : 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox",
    })
    if (c.req.header('If-None-Match') === item.httpEtag) {
      headers.delete('Content-Length')
      return new Response(null, { status: 304, headers })
    }
    return new Response('body' in item ? (item as R2ObjectBody).body : null, { headers })
  })
}
