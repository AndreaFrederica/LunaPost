import { mavenArtifactId, projectArtifacts, type Catalog } from '@andrea/contracts'
import { metadataChecksum } from './maven-publish.js'
import { sourcesFor } from './downloads.js'
import type { Context, Hono } from 'hono'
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
    const sum = await metadataChecksum(bucket, path)
    if (sum) return c.text(sum, 200, { 'Cache-Control': 'no-cache' })
    const key = prefix + path
    const item = c.req.method === 'HEAD' ? await bucket.head(key) : await bucket.get(key)
    if (!item) return c.notFound()
    const headers = new Headers({
      'Content-Type': /\.(pom|xml)$/.test(path) ? 'application/xml' : 'application/octet-stream',
      'Content-Length': String(item.size), ETag: item.httpEtag,
      'Last-Modified': item.uploaded.toUTCString(),
      'Cache-Control': path.includes('/maven-metadata.xml') ? 'no-cache' : 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox",
    })
    if (c.req.header('If-None-Match') === item.httpEtag) {
      headers.delete('Content-Length')
      return new Response(null, { status: 304, headers })
    }
    return new Response('body' in item ? (item as R2ObjectBody).body : null, { headers })
  })
}

const projectRoot = '/api/maven/lunapost/'
const groupPath = 'cc/sirrus/lunapost/'

export function developerKey(header = '') {
  const [scheme, value] = header.split(' ')
  if (scheme.toLowerCase() === 'bearer') return value
  if (scheme.toLowerCase() === 'basic') {
    try {
      const pair = atob(value)
      if (pair.startsWith('lunapost:')) return pair.slice(9)
    } catch { return }
  }
}

function projectPom(artifact: string, version: string, extension: string) {
  return '<project xmlns="http://maven.apache.org/POM/4.0.0"><modelVersion>4.0.0</modelVersion>' +
    '<groupId>cc.sirrus.lunapost</groupId><artifactId>' + artifact + '</artifactId><version>' + version +
    '</version><packaging>' + extension + '</packaging></project>'
}

export function developerBrowserIndex(catalog: Catalog) {
  const objects: { path: string; size?: number; uploaded?: string; coordinate?: string; preview?: string }[] = []
  const entries = []
  for (const project of catalog.projects) {
    for (const item of projectArtifacts(project)) {
      const { artifact, version, coordinate, file, extension } = item
      const folder = groupPath + artifact + '/' + version + '/'
      const uploaded = item.release.publishedAt
      const path = folder + item.name
      objects.push({ path, size: file.size, uploaded, coordinate })
      for (const algo of ['sha1', 'sha512'] as const) {
        const preview = file[algo]
        if (preview) objects.push({ path: path + '.' + algo, size: preview.length, uploaded, preview })
      }
      if (item.classifier) continue
      const pom = folder + artifact + '-' + version + '.pom'
      const preview = projectPom(artifact, version, extension)
      objects.push({ path: pom, uploaded, coordinate, preview, size: preview.length })
      entries.push({ group: 'cc.sirrus.lunapost', artifact, version, path: pom, coordinate })
    }
  }
  return { objects, entries }
}

export function registerProjectMaven(app: Hono<AppEnv>,
  catalog: (c: Context<AppEnv>) => Promise<Catalog>,
  authorize: (c: Context<AppEnv>, token: string) => Promise<200 | 401 | 403>) {
  app.get(projectRoot + '*', async c => {
    c.header('Cache-Control', 'private, no-store')
    c.header('Vary', 'Authorization')
    c.header('X-Content-Type-Options', 'nosniff')
    const token = developerKey(c.req.header('Authorization'))
    const status = token ? await authorize(c, token) : 401
    if (status !== 200) {
      if (status === 401) c.header('WWW-Authenticate', 'Basic realm="LunaPost Maven"')
      return c.body(null, status)
    }
    let path: string
    try { path = decodeURIComponent(c.req.path.slice(projectRoot.length)) } catch { return c.notFound() }
    const { projects } = await catalog(c)
    if (!path || path === 'index.json') {
      return c.json(projects.flatMap(project => projectArtifacts(project).map(item => ({
        coordinate: item.coordinate, filename: item.file.name,
        path: groupPath + [item.artifact, item.version, item.name].join('/'),
      }))))
    }
    if (!path.startsWith(groupPath)) return c.notFound()
    const parts = path.slice(groupPath.length).split('/')
    const [artifact, version, name] = parts
    const project = projects.find(p => mavenArtifactId(p.slug) === artifact)
    if (!project) return c.notFound()
    const items = projectArtifacts(project)
    if (!items.length) return c.notFound()
    const group = '<groupId>cc.sirrus.lunapost</groupId><artifactId>' + artifact + '</artifactId>'
    const xml = (body: string) => c.body(body, 200, { 'Content-Type': 'application/xml' })
    if (parts.length === 2 && version === 'maven-metadata.xml') {
      const releases = items.filter(i => !i.classifier).sort((a,b) => (b.release.publishedAt ?? '').localeCompare(a.release.publishedAt ?? ''))
      const stable = releases.find(i => i.release.type === 'release')
      const versions = releases.map(i => '<version>' + i.version + '</version>').join('')
      return xml('<metadata>' + group + '<versioning><latest>' + releases[0].version + '</latest>' +
        (stable ? '<release>' + stable.version + '</release>' : '') + '<versions>' + versions + '</versions></versioning></metadata>')
    }
    if (parts.length !== 3) return c.notFound()
    const primary = items.find(i => i.version === version && !i.classifier)
    if (!primary) return c.notFound()
    if (name === artifact + '-' + version + '.pom') {
      return xml(projectPom(artifact, version, primary.extension))
    }
    const item = items.find(i => i.version === version && i.name === name.replace(/\.(sha1|sha512)$/, ''))
    if (!item) return c.notFound()
    if (name !== item.name) {
      const checksum = name.endsWith('.sha1') ? item.file.sha1 : item.file.sha512
      return checksum ? c.text(checksum) : c.notFound()
    }
    const sources = sourcesFor({ project, version: item.release, file: item.file })
      .filter(s => s.url.startsWith('https://')).sort((a,b) => b.priority - a.priority)
    if (!sources.length) return c.body(null, 503)
    return c.redirect(sources[0].url, 302)
  })
}
