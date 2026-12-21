<template>
  <div class="browser">
    <div class="trail">
      <q-icon name="folder_open" size="20px" />
      <router-link :to="link('')">{{ repo }}</router-link>
      <template v-for="crumb in crumbs" :key="crumb.path">
        <span>/</span><router-link :to="link(crumb.path)">{{ crumb.name }}</router-link>
      </template>
      <q-space />
      <q-btn flat dense round :icon="copied === share ? 'done' : 'link'" :title="tr('复制目录链接','Copy directory URL')" @click="emit('copy', share)" />
      <q-btn flat dense round icon="refresh" :disable="loading" :title="tr('刷新','Refresh')" @click="emit('retry')" />
    </div>
    <q-linear-progress v-if="loading" indeterminate />
    <div v-if="failed" class="notice">{{ tr('读取失败，请刷新重试','Could not load files. Retry above.') }}</div>
    <div v-else class="panes">
      <aside>
        <div class="heading">{{ tr('目录树','Folders') }}</div>
        <q-tree :nodes="[tree]" node-key="path" dense v-model:expanded="expanded" :selected="dir" selected-color="primary" @update:selected="select">
          <template #default-header="{node, expanded: open}">
            <q-icon :name="open ? 'folder_open' : 'folder'" color="primary" size="17px" class="q-mr-xs" />{{ node.label }}
          </template>
        </q-tree>
      </aside>
      <main>
        <div class="tools">
          <q-btn flat dense round icon="arrow_upward" :disable="!dir" :to="link(parent(dir))" :title="tr('上一级','Parent folder')" />
          <strong>{{ current?.children.length || 0 }} {{ tr('个目录','folders') }} · {{ current?.items.length || 0 }} {{ tr('个文件','files') }}</strong>
          <q-space />
          <q-input v-model="search" dense outlined clearable :placeholder="tr('筛选当前目录','Filter folder')"><template #prepend><q-icon name="search" size="18px" /></template></q-input>
        </div>
        <div class="line heading"><span>{{ tr('名称','Name') }}</span><span>{{ tr('大小','Size') }}</span><span>{{ tr('更新时间','Modified') }}</span><span /></div>
        <router-link v-for="folder in folders" :key="folder.path" :to="link(folder.path)" class="line">
          <span class="name"><q-icon name="folder" color="primary" />{{ folder.label }}</span>
          <span>—</span><span>—</span><q-icon name="chevron_right" />
        </router-link>
        <div v-for="file in visible" :key="file.path" class="line">
          <button class="name" @click="openFile(file)"><q-icon :name="icon(file.path)" />{{ name(file.path) }}</button>
          <span :title="file.size == null ? '' : file.size + ' B'">{{ size(file.size) }}</span>
          <time :datetime="file.uploaded">{{ date(file.uploaded) }}</time>
          <button v-if="file.coordinate" :title="tr('复制坐标','Copy coordinate')" @click="emit('copy', file.coordinate)"><q-icon :name="copied === file.coordinate ? 'done' : 'content_copy'" /></button>
          <a v-else-if="repo === 'releases'" :href="root + file.path" :download="name(file.path)" :title="tr('下载','Download') + ' ' + name(file.path)"><q-icon name="download" size="19px" /></a>
        </div>
        <div v-if="!loading && !visible.length && !folders.length" class="notice">{{ !current ? tr('目录不存在','Folder not found') : tr('没有匹配的内容','No entries') }}</div>
      </main>
    </div>
    <q-dialog :model-value="!!selected" @update:model-value="closeFile">
      <q-card v-if="selected" class="detail">
        <div class="row items-center no-wrap"><q-icon :name="icon(selected.path)" size="24px" class="q-mr-sm" /><strong class="col">{{ name(selected.path) }}</strong><q-btn round flat dense icon="close" v-close-popup /></div>
        <p>{{ size(selected.size) }} · {{ date(selected.uploaded) }}</p>
        <div class="row q-gutter-sm">
          <q-btn v-if="selected.coordinate" color="primary" no-caps icon="content_copy" :label="selected.coordinate" @click="emit('copy',selected.coordinate)" />
          <q-btn v-if="repo === 'releases'" color="primary" no-caps icon="download" :href="root + selected.path" :download="name(selected.path)" :label="tr('下载','Download')" />
          <q-btn flat no-caps :icon="copied === root + selected.path ? 'done' : 'link'" :label="tr('复制下载链接','Copy URL')" @click="emit('copy',root + selected.path)" />
        </div>
        <q-linear-progress v-if="reading" indeterminate class="q-mt-md" />
        <section v-for="block in blocks" :key="block.label">
          <div class="row items-center"><b>{{ block.label }}</b><q-space /><q-btn v-if="block.text" flat round dense :icon="copied === block.text ? 'done' : 'content_copy'" :title="tr('复制','Copy')" @click="emit('copy',block.text)" /></div>
          <pre>{{ block.text || tr('无法读取此文件','Unable to load file') }}</pre>
        </section>
      </q-card>
    </q-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
type Entry = { path: string; size?: number; uploaded?: string; coordinate?: string; preview?: string }
type Folder = { label: string; path: string; children: Folder[]; items: Entry[] }
const props = defineProps<{ repo: string; files: Entry[]; root: string; zh: boolean; loading: boolean; failed: boolean; copied: string }>()
const emit = defineEmits<{ copy: [value: string]; retry: [] }>()
const tr = (zh: string, en: string) => props.zh ? zh : en
const route = useRoute()
const router = useRouter()
const name = (s: string) => s.split('/').pop()!
const parent = (s: string) => s.split('/').slice(0,-1).join('/')
const active = computed(() => (route.query.repo || 'releases') === props.repo)
const dir = computed(() => active.value && typeof route.query.dir === 'string' ? route.query.dir : '')
const link = (path: string) => ({ path: '/maven', query: { repo: props.repo, dir: path || undefined } })
const share = computed(() => new URL(router.resolve(link(dir.value)).href, location.origin).href)
const select = (path: string | null) => { if (path != null) void router.push(link(path)) }
const search = ref('')
const expanded = ref<string[]>([''])
const crumbs = computed(() => {
  const parts = dir.value ? dir.value.split('/') : []
  return parts.map((name,i) => ({ name, path: parts.slice(0,i+1).join('/') }))
})
const catalog = computed(() => {
  const map = new Map<string, Folder>()
  function add(path: string): Folder {
    const folder = { label: name(path) || props.repo, path, children: [], items: [] }
    map.set(path,folder)
    return folder
  }
  const root = add('')
  for (const file of props.files) {
    let node = root
    for (const part of file.path.split('/').slice(0,-1)) {
      const path = node.path ? node.path + '/' + part : part
      let child = map.get(path)
      if (!child) {
        child = add(path)
        node.children.push(child)
      }
      node = child
    }
    node.items.push(file)
  }
  return map
})
watch(() => props.loading, pending => {
  if (!pending) expanded.value = [...catalog.value.keys()].filter(path =>
    catalog.value.size <= 20 || path.split('/').length <= 3 || dir.value.startsWith(path + '/') || path === dir.value)
}, { immediate: true })
const tree = computed(() => catalog.value.get('')!)
const current = computed(() => catalog.value.get(dir.value))
watch(dir, () => {
  search.value = ''
  expanded.value = [...new Set([...expanded.value, '', ...crumbs.value.map(c => c.path)])]
}, { immediate: true })
const matches = (value: string) => value.toLowerCase().includes((search.value || '').trim().toLowerCase())
const folders = computed(() => current.value?.children.filter(f => matches(f.label)) || [])
const visible = computed(() => current.value?.items.filter(f => matches(name(f.path))) || [])
const selected = computed(() => current.value?.items.find(f => active.value && name(f.path) === route.query.file))
const openFile = (f: Entry) => router.replace({ query: { ...link(dir.value).query, file: name(f.path) } })
const closeFile = () => router.replace(link(dir.value))
const checksum = /\.(sha1|sha256|sha512|md5)$/
const text = /\.(xml|pom|asc|module)$/
const icon = (path: string) => checksum.test(path) ? 'fingerprint' : path.endsWith('.asc') ? 'verified_user' : text.test(path) ? 'code' : 'inventory_2'
const size = (n?: number) => n == null ? '—' : n < 1024 ? n + ' B' : n < 1048576 ? (n/1024).toFixed(1) + ' KiB' : (n/1048576).toFixed(2) + ' MiB'
const date = (s?: string) => !s ? '—' : new Date(s).toLocaleString(tr('zh-CN','en-GB'), { dateStyle: 'short', timeStyle: 'short' })
const reading = ref(false)
const blocks = ref<{ label: string; text: string }[]>([])
watch(selected, async (item, _, cleanup) => {
  blocks.value = []
  reading.value = false
  if (!item) return
  const ctl = new AbortController()
  cleanup(() => ctl.abort())
  const paths = current.value!.items.filter(f => (f.path === item.path && (text.test(f.path) || checksum.test(f.path))) ||
    (checksum.test(f.path) && f.path.replace(checksum,'') === item.path))
  reading.value = true
  const data = await Promise.all(paths.map(async f => {
    const label = f.path.split('.').pop()!.toUpperCase()
    if (f.preview) return { label, text: f.preview }
    if ((f.size ?? 0) > 524288) return { label, text: tr('超过 512 KiB，请下载查看','Over 512 KiB. Download to view.') }
    try {
      const response = await fetch(props.root + f.path, { signal: ctl.signal })
      return { label, text: response.ok ? (await response.text()).trim() : '' }
    } catch { return { label, text: '' } }
  }))
  if (!ctl.signal.aborted) { blocks.value = data; reading.value = false }
}, { immediate: true })
</script>

<style scoped>
.browser { margin:20px 0; border:1px solid var(--app-border); background:var(--app-surface); border-radius:16px; overflow:hidden; }
.trail,.tools,.name { display:flex; align-items:center; gap:10px; }
.trail,.tools { flex-wrap:wrap; padding:14px 18px; border-bottom:1px solid var(--app-border); }
.trail span,.heading,time,.notice,.detail p { color:var(--app-muted); }
a,button { color:inherit; text-decoration:none; overflow-wrap:anywhere; }
a:hover,button:hover { color:var(--q-primary); }
.panes { display:grid; grid-template-columns:minmax(200px,25%) minmax(0,1fr); }
aside { padding:16px; background:var(--app-surface-muted); border-right:1px solid var(--app-border); overflow:auto; }
aside .q-tree { color:var(--app-muted); }
aside :deep(.q-tree__node-header-content:not(.text-primary)) { color:var(--app-text); }
aside .heading { margin:4px 0 14px; }
.heading { font-weight:600; font-size:13px; }
.line { display:grid; grid-template-columns:minmax(0,1fr) 88px 144px 26px; padding:12px 18px; gap:10px; align-items:center; border-bottom:1px solid var(--app-border); font-size:13px; }
.line:last-child { border:0; }
.line:hover { background:var(--app-surface-muted); }
.name { background:none; border:none; text-align:left; padding:0; cursor:pointer; font:inherit; }
.name .q-icon { flex:none; font-size:18px; }
.notice { padding:28px; text-align:center; }
.detail { width:740px; max-width:94vw; padding:24px; overflow-wrap:anywhere; }
.detail p { margin:10px 0; }
section { margin-top:18px; }
pre { background:var(--app-surface-muted); padding:12px; border-radius:10px; white-space:pre-wrap; overflow-wrap:anywhere; max-height:40vh; overflow:auto; margin:4px 0; }
@media(max-width:900px) {
  .panes { grid-template-columns:100%; }
  aside { max-height:210px; border:0; border-bottom:1px solid var(--app-border); }
  .line { grid-template-columns:1fr 1fr 24px; padding:12px; gap:6px; }
  .name { grid-column:1/3; }
  .line>:last-child { grid-area:1/3/3/4; }
  .line.heading { display:none; }
  .line>span:nth-child(2),time { font-size:12px; color:var(--app-muted); }
}
</style>
