<template>
  <q-page class="page-shell repo q-py-xl">
    <nav v-if="auth.canPublish" class="row q-gutter-sm q-mb-md">
      <q-btn no-caps :outline="!developer" :unelevated="developer" color="primary" icon="lock_open" :label="zh ? '站内发布' : 'LunaPost releases'" to="/maven?repo=lunapost" />
      <q-btn no-caps :outline="developer" :unelevated="!developer" color="primary" icon="public" :label="zh ? '公开镜像' : 'Public mirror'" to="/maven?repo=releases" />
    </nav>
    <header>
      <div class="eyebrow"><q-icon name="inventory_2" size="20px" /> LUNAPOST / MAVEN</div>
      <h1>{{ zh ? 'Maven 仓库' : 'Maven repository' }}</h1>
      <p v-if="developer">{{ zh ? '已使用开发者账号登录，可浏览目录和复制依赖。Gradle 下载仍需只读 API Key，请将它保存到环境变量 LUNAPOST_TOKEN。' : 'Browse with your account. Set LUNAPOST_TOKEN to a read-only API key for Gradle downloads.' }}</p>
      <p v-else>{{ zh ? '在项目中添加仓库，然后按版本复制依赖声明。' : 'Add this repository, then copy a versioned dependency below.' }}</p>
      <div class="snippet"><code>{{ setup }}</code><q-btn flat round :aria-label="label" :icon="copied === setup ? 'done' : 'content_copy'" @click="copy(setup)" /></div>
    </header>
    <q-expansion-item v-if="!auth.canPublish" class="q-mt-md" icon="lock" :label="zh ? '站内发布 · 开发者 Maven' : 'LunaPost releases · Developer Maven'">
      <p>{{ zh ? '在账号设置创建只读 API Key，存入环境变量 LUNAPOST_TOKEN。仅开发者及管理员可用。项目的版本下载菜单提供对应坐标。' : 'Set LUNAPOST_TOKEN to a read-only account API key. Developers and admins only. Find coordinates in the version download menu.' }}</p>
      <div class="snippet"><code>{{ developerSetup }}</code><q-btn flat round :aria-label="label" :icon="copied === developerSetup ? 'done' : 'content_copy'" @click="copy(developerSetup)" /></div>
      <p>{{ zh ? '完整坐标索引（需认证）' : 'Authenticated coordinate index' }} <code>{{ developerRoot }}index.json</code></p>
    </q-expansion-item>
    <nav class="row q-gutter-sm q-mt-md">
      <q-btn no-caps :outline="projects" :unelevated="!projects" color="primary" icon="folder_open" :label="zh ? '目录浏览' : 'Files'" :to="{ path: '/maven', query: { repo } }" />
      <q-btn no-caps :outline="!projects" :unelevated="projects" color="primary" icon="view_list" :label="zh ? '项目与版本' : 'Projects'" :to="{ path: '/maven', query: { repo, view: 'projects' } }" />
    </nav>
    <MavenBrowser :key="repo" :repo="repo" v-if="!projects" :files="files" :root="root" :zh="zh" :loading="loading" :failed="failed" @retry="load" @copy="copy" :copied="copied" />
    <template v-else>
      <section class="row items-center justify-between q-gutter-y-md">
        <h2>{{ zh ? '已发布版本' : 'Releases' }} <small>{{ results.length }}</small></h2>
        <q-input v-model="query" dense outlined :placeholder="zh ? '搜索坐标或版本' : 'Search coordinates or version'" type="search">
          <template #prepend><q-icon name="search" /></template>
        </q-input>
      </section>
      <q-linear-progress v-if="loading" indeterminate />
      <div v-if="failed" class="empty">{{ zh ? '暂时无法读取仓库' : 'Repository unavailable' }} <q-btn flat @click="load">{{ zh ? '重试' : 'Retry' }}</q-btn></div>
      <div v-else-if="!loading && !results.length" class="empty">{{ query ? (zh ? '没有匹配的版本' : 'No matching versions') : (zh ? '暂无已发布的版本' : 'No releases yet') }}</div>
      <article v-for="item in results" :key="item.path">
        <div class="identity"><small>{{ item.group }}</small><h3>{{ item.artifact }} <q-badge outline color="primary">{{ item.version }}</q-badge></h3></div>
        <q-btn flat no-caps icon="folder_open" :label="zh ? '全部文件' : 'All files'" :to="{ path: '/maven', query: { repo, dir: item.path.slice(0, item.path.lastIndexOf('/')) } }" />
        <a v-if="!developer" :href="root + item.path">POM <q-icon name="download" /></a>
        <a v-if="item.jar" :href="root + item.jar">JAR <q-icon name="download" /></a>
        <q-btn outline no-caps :icon="copied === dep(item) ? 'done' : 'content_copy'" @click="copy(dep(item))">{{ zh ? '复制依赖' : 'Copy Gradle' }}</q-btn>
      </article>
    </template>
    <p v-if="copyFailed" role="alert">{{ zh ? '请手动复制' : 'Copy manually' }} <code>{{ copyFailed }}</code></p>
  </q-page>
</template>

<script setup lang="ts">
import { useAuthStore } from '../stores/auth'
import { computed, watch, ref } from 'vue'
import { useI18n } from '../i18n'
import { useRoute } from 'vue-router'
import MavenBrowser from '../components/MavenBrowser.vue'
const route = useRoute()
const auth = useAuthStore()
const developer = computed(() => auth.canPublish && (route.query.repo === 'lunapost' ||
  (!route.query.repo && !route.query.dir && !route.query.file)))
const repo = computed(() => developer.value ? 'lunapost' : 'releases')
const projects = computed(() => route.query.view === 'projects')
const files = ref<{ path: string; size?: number; uploaded?: string; coordinate?: string; preview?: string }[]>([])
type Entry = { group: string; artifact: string; version: string; path: string; jar?: string; coordinate?: string }
const { locale } = useI18n()
const zh = computed(() => locale.value === 'zh-CN')
const label = computed(() => zh.value ? '复制仓库配置' : 'Copy repository')
const publicRoot = new URL('/api/maven/releases/', location.origin).href
const developerRoot = new URL('/api/maven/lunapost/', location.origin).href
const developerSetup = `repositories {
    maven {
        url = uri("${developerRoot}")
        credentials {
            username = "lunapost"
            password = System.getenv("LUNAPOST_TOKEN")
        }
        content { includeGroup("cc.sirrus.lunapost") }
    }
}`
const root = computed(() => developer.value ? developerRoot : publicRoot)
const setup = computed(() => developer.value ? developerSetup : 'repositories {\n    maven { url = uri("' + publicRoot + '") }\n}')
const dep = (e: Entry) => 'implementation("' + (e.coordinate ?? [e.group, e.artifact, e.version].join(':')) + '")'
const entries = ref<Entry[]>([])
const query = ref('')
const loading = ref(true)
const failed = ref(false)
const copied = ref('')
const copyFailed = ref('')
const results = computed(() => entries.value.filter(e => dep(e).toLowerCase().includes(query.value.trim().toLowerCase())))
async function copy(value: string) {
  copied.value = copyFailed.value = ''
  try { await navigator.clipboard.writeText(value); copied.value = value }
  catch { copyFailed.value = value }
}
let generation = 0
async function load() {
  const id = ++generation
  const endpoint = developer.value ? '/api/v1/account/maven-index' : '/api/maven/index'
  query.value = ''
  failed.value = false
  loading.value = true
  entries.value = []
  files.value = []
  try {
    let cursor = ''
    do {
      const response = await fetch(endpoint + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''), { cache: 'no-cache' })
      if (!response.ok) throw new Error()
      const page = await response.json()
      if (id !== generation) return
      files.value.push(...(page.objects ?? []))
      entries.value.push(...page.entries)
      cursor = page.cursor
    } while (cursor)
    entries.value.sort((a,b) => a.artifact.localeCompare(b.artifact) || b.version.localeCompare(a.version, 'en', { numeric: true }))
  } catch { if (id === generation) failed.value = true }
  finally { if (id === generation) loading.value = false }
}
watch([repo, () => auth.account?.id], load, { immediate: true })
</script>

<style scoped>
.repo { max-width: 1280px; }
header, article, .empty { background: var(--app-surface); border: 1px solid var(--app-border); border-radius: 18px; padding: clamp(18px, 4vw, 38px); }
header { background: radial-gradient(ellipse at top right, color-mix(in srgb, var(--q-primary) 16%, transparent), transparent 68%), var(--app-surface); }
.eyebrow, article, .snippet { display:flex; align-items:center; gap:14px; }
.eyebrow { font-size:12px; font-weight:700; letter-spacing:2px; }
h1,h2,h3 { font-weight:700; line-height:1.3; margin:0; }
h1 { font-size:clamp(30px,5vw,46px); margin:16px 0 8px; }
h2 { font-size:22px; }
h3 { font-size:18px; }
p,small,.empty { color:var(--app-muted); }
.snippet { padding:14px 18px; border-radius:12px; background:#182335; color:#caf2e3; justify-content:space-between; }
code { white-space:pre-wrap; overflow-wrap:anywhere; }
section { margin:32px 0 16px; }
article { flex-wrap:wrap; padding:18px 22px; margin:10px 0; }
.identity { flex:1 1 260px; overflow-wrap:anywhere; }
a { color:inherit; font-weight:600; text-decoration:none; padding:6px; }
a:hover { text-decoration:underline; }
@media(max-width:600px){ .q-field { width:100%; } .snippet { font-size:12px; padding:10px; } }
</style>
