import type { Project } from './index.js'

const hex = (value: string) => Array.from(new TextEncoder().encode(value), b => b.toString(16).padStart(2, '0')).join('')
const safe = (value: string) => /^[a-zA-Z0-9_][a-zA-Z0-9_.+-]*$/.test(value) && !value.startsWith('encoded-')
  ? value : 'encoded-' + hex(value)

export const mavenArtifactId = safe

export function projectArtifacts(project: Project) {
  if (project.status !== 'approved') return []
  const artifact = mavenArtifactId(project.slug)
  const listed = project.versions.filter(v => v.status === 'listed')
  const counts = new Map<string, number>()
  for (const v of listed) counts.set(v.version, (counts.get(v.version) ?? 0) + 1)
  return listed.flatMap(release => {
    const version = counts.get(release.version) === 1 ? safe(release.version) : 'encoded-id-' + hex(release.id)
    const files = release.files.filter(f => f.reviewStatus === 'approved' &&
      (f.sources.length || project.cdnRules?.some(rule => rule.enabled)))
    const primary = files.find(f => f.primary) ?? files[0]
    return files.map(file => {
      const suffix = file.name.match(/\.([a-zA-Z0-9]+)$/)?.[1]?.toLowerCase()
      const extension = !suffix || ['pom','module','sha1','sha256','sha512','md5'].includes(suffix) ? 'bin' : suffix
      const classifier = file === primary ? '' : 'file-' + safe(file.id)
      const name = artifact + '-' + version + (classifier ? '-' + classifier : '') + '.' + extension
      const coordinate = 'cc.sirrus.lunapost:' + artifact + ':' + version + (classifier ? ':' + classifier : '') + (extension === 'jar' ? '' : '@' + extension)
      return { artifact, version, release, file, extension, classifier, name, coordinate }
    })
  })
}
