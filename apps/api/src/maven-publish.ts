import type { Hono } from 'hono'
import { SaxesParser } from 'saxes'
import { md5 } from '@noble/hashes/legacy'
import type { AppEnv } from './app.js'

const root = '/api/maven/releases/'
const prefix = 'maven/releases/'
const checksum = /\.(sha1|sha256|sha512|md5)$/
const algos = { sha1: 'SHA-1', sha256: 'SHA-256', sha512: 'SHA-512', md5: 'MD5' }
type Algo = keyof typeof algos
const atom = /^[a-zA-Z0-9_][a-zA-Z0-9_+-]{0,179}$/
const segment = /^[a-zA-Z0-9_][a-zA-Z0-9_.+-]{0,179}$/
export const validGA = (group: string, artifact: string) =>
  group.split('.').every(p => atom.test(p)) && segment.test(artifact)
export const bindingKey = (group: string, artifact: string) => 'maven-owner:' + group + ':' + artifact
const hex = (bytes: Uint8Array) => Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('')

async function digest(obj: Pick<R2ObjectBody, 'body' | 'arrayBuffer'>, algo: Algo) {
  // Workers hash the R2 stream without buffering an entire JAR.
  const { DigestStream } = crypto as Crypto & { DigestStream?: new (algorithm: string) => WritableStream<Uint8Array> & { digest: Promise<ArrayBuffer> } }
  if (DigestStream) {
    const sink = new DigestStream(algos[algo])
    await obj.body.pipeTo(sink)
    return hex(new Uint8Array(await sink.digest))
  }
  const data = await obj.arrayBuffer()
  return algo === 'md5' ? hex(md5(new Uint8Array(data))) :
    hex(new Uint8Array(await crypto.subtle.digest(algos[algo], data)))
}

function xmlFields(xml: string) {
  const parser = new SaxesParser()
  const stack: string[] = []
  const fields = new Map<string, string[]>()
  parser.on('doctype', () => { throw new Error('No DTD') })
  parser.on('opentag', tag => {
    stack.push(tag.name)
    if (stack.length > 64) throw new Error('XML nesting')
    const key = stack.join('/')
    const values = fields.get(key) ?? []
    values.push('')
    fields.set(key, values)
  })
  const add = (text: string) => {
    const values = fields.get(stack.join('/'))
    if (values) values[values.length - 1] += text
  }
  parser.on('text', add)
  parser.on('cdata', add)
  parser.on('closetag', () => { stack.pop() })
  parser.write(xml).close()
  return (path: string) => (fields.get(path) ?? []).map(s => s.trim())
}

const metadataName = 'maven-metadata.xml'
export async function metadataChecksum(bucket: R2Bucket, path: string) {
  const algo = path.match(checksum)?.[1] as Algo | undefined
  if (!algo || !path.endsWith('/' + metadataName + '.' + algo)) return
  const obj = await bucket.get(prefix + path.slice(0, -algo.length - 1))
  if (obj) return digest(obj, algo)
}

// Rebuild from the POM inventory, including versions published before HTTP PUT support.
// Conditional writes prevent concurrent publishers from losing each other's versions.
async function updateMetadata(bucket: R2Bucket, group: string, artifact: string, submitted?: { xml: string; get: ReturnType<typeof xmlFields> }) {
  const base = prefix + group.replaceAll('.', '/') + '/' + artifact + '/'
  const key = base + metadataName
  for (let attempt = 0; attempt < 4; attempt++) {
    const old = await bucket.head(key)
    const versions = new Map<string, number>()
    let cursor: string | undefined
    do {
      const page: R2Objects = await bucket.list({ prefix: base, cursor, limit: 1000 })
      for (const obj of page.objects) {
        const parts = obj.key.slice(base.length).split('/')
        const version = parts[0]
        if (parts.length === 2 && segment.test(version) && parts[1] === artifact + '-' + version + '.pom')
          versions.set(version, obj.uploaded.getTime())
      }
      cursor = page.truncated ? page.cursor : undefined
    } while (cursor)
    if (!versions.size) return false
    const ordered = [...versions.keys()].sort((a,b) => versions.get(a)! - versions.get(b)!)
    const latest = ordered[ordered.length - 1]
    const updated = new Date(versions.get(latest)!).toISOString().replace(/\D/g, '').slice(0, 14)
    if (submitted) {
      const { get } = submitted
      const listed = get('metadata/versioning/versions/version')
      if (get('metadata/groupId').join(':') !== group || get('metadata/artifactId').join(':') !== artifact ||
          listed.length !== versions.size || !ordered.every(v => listed.includes(v)) ||
          ['latest', 'release'].some(k => get('metadata/versioning/' + k).some(v => !versions.has(v)))) return false
    }
    const xml = submitted?.xml ?? '<metadata><groupId>' + group + '</groupId><artifactId>' + artifact +
      '</artifactId><versioning><latest>' + latest + '</latest><release>' + latest + '</release><versions>' +
      ordered.map(v => '<version>' + v + '</version>').join('') +
      '</versions><lastUpdated>' + updated + '</lastUpdated></versioning></metadata>'
    if (await bucket.put(key, xml, { onlyIf: old ? { etagMatches: old.etag } : { etagDoesNotMatch: '*' } })) return true
  }
  return false
}

export function registerMavenPublish(app: Hono<AppEnv>, authorize: (
  c: import('hono').Context<AppEnv>, key: string, group: string, artifact: string
) => Promise<200 | 401 | 403>, parseKey: (header?: string) => string | undefined) {
  app.put(root + '*', async c => {
    c.header('Cache-Control', 'private, no-store')
    const token = parseKey(c.req.header('Authorization'))
    const unauthorized = () => {
      c.header('WWW-Authenticate', 'Basic realm="LunaPost Maven"')
      return c.body(null, 401)
    }
    if (!token) return unauthorized()
    let path: string
    try { path = decodeURIComponent(c.req.path.slice(root.length)) } catch { return c.notFound() }
    const parts = path.split('/')
    if (!parts.every(p => segment.test(p))) return c.notFound()
    const name = parts.pop()!
    const algo = name.match(checksum)?.[1] as Algo | undefined
    const filename = name.replace(checksum, '')
    const metadata = filename === metadataName
    const version = metadata ? '' : parts.pop()
    const artifact = parts.pop()
    const group = parts.join('.')
    if (!artifact || !parts.every(p => atom.test(p)) || !validGA(group, artifact)) return c.notFound()
    const stem = artifact + '-' + version
    if (!metadata && (!version || version.endsWith('-SNAPSHOT') || !filename.startsWith(stem) ||
      !/^(?:-[\w.+-]+)?\.(jar|pom|module|zip|aar)(?:\.asc)?$/.test(filename.slice(stem.length)))) return c.notFound()
    const status = await authorize(c, token, group, artifact)
    if (status === 401) return unauthorized()
    if (status !== 200) return c.body(null, 403)
    const bucket = c.env.STORAGE
    if (!bucket) return c.body(null, 503)
    const key = prefix + path
    const isPom = filename === stem + '.pom'
    const limit = algo ? 256 : metadata || isPom ? 2 * 1024 * 1024 : 100 * 1024 * 1024
    const size = Number(c.req.header('Content-Length'))
    if (!size || !c.req.raw.body) return c.body(null, 411)
    if (size > limit) return c.body(null, 413)
    let value: ArrayBuffer | ReadableStream = c.req.raw.body
    if (algo) {
      const target = await bucket.get(key.slice(0, -algo.length - 1))
      if (!target) return c.body(null, 409)
      const input = await c.req.text()
      if (input.trim().toLowerCase() !== await digest(target, algo)) return c.text('Checksum mismatch', 422)
      if (metadata) return c.body(null, 204)
      value = new TextEncoder().encode(input).buffer
    } else if (metadata || isPom) {
      value = await c.req.arrayBuffer()
      const xml = new TextDecoder().decode(value)
      let get: ReturnType<typeof xmlFields>
      try { get = xmlFields(xml) } catch { return c.text('Invalid Maven XML', 422) }
      if (metadata) {
        if (!await updateMetadata(bucket, group, artifact, { xml, get })) return c.text('Refresh metadata and retry', 409)
        return c.body(null, 204)
      }
      if (get('project/groupId').join(':') !== group || get('project/artifactId').join(':') !== artifact ||
          get('project/version').join(':') !== version) return c.text('POM coordinates do not match', 422)
    }
    const existing = await bucket.head(key)
    if (existing) {
      if (existing.size !== size) return c.body(null, 409)
      const obj = await bucket.get(key)
      if (!obj) return c.body(null, 409)
      const incoming = value instanceof ArrayBuffer
        ? hex(new Uint8Array(await crypto.subtle.digest('SHA-256', value)))
        : await digest({ body: value, arrayBuffer: () => c.req.arrayBuffer() }, 'sha256')
      if (await digest(obj, 'sha256') !== incoming)
        return c.text('Release files are immutable', 409)
    } else if (!await bucket.put(key, value, { onlyIf: { etagDoesNotMatch: '*' } })) {
      return c.body(null, 409)
    }
    if (!algo && isPom && !await updateMetadata(bucket, group, artifact)) return c.body(null, 409)
    return c.body(null, existing ? 204 : 201)
  })
}
