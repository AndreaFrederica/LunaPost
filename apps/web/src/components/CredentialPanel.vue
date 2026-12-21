<template>
  <section class="vault">
    <div class="bar">
      <q-icon name="vpn_key" color="primary" size="25px" />
      <div class="col"><h2>{{ title }}</h2><small>{{ slug ? slug : tr('个人账号 · 启动器、构建与自动化','Personal account · Launchers, builds and automation') }}</small></div>
      <q-btn unelevated no-caps icon="add" color="primary" :disable="!ready" :label="tr('创建','Create')" @click="open()" />
    </div>
    <p v-if="error && !show" class="text-negative" role="alert">{{ error }}</p>
    <q-linear-progress v-if="loading" indeterminate />
    <div v-for="key in visible" :key="key.id" class="bar entry">
      <div class="col info">
        <strong>{{ key.name }}</strong>
        <small>{{ new Date(key.createdAt).toLocaleString() }} · ID {{ key.id.slice(0,8) }}</small>
        <div class="badges"><span v-for="scope in key.scopes" :key="scope">{{ scope.replace('bound-project:', '') }}</span></div>
      </div>
      <small v-if="key.revokedAt">{{ tr('已撤销','Revoked') }}</small>
      <template v-else>
        <q-btn flat no-caps color="primary" icon="tune" :label="tr('编辑','Edit')" @click="open(key)" />
        <q-btn flat round color="negative" icon="delete_outline" :aria-label="tr('撤销','Revoke')" @click="open(key, true)" />
      </template>
    </div>
    <p v-if="ready && !visible.length">{{ tr('暂无有效密钥','No active credentials') }}</p>
    <q-btn v-if="inactive" flat no-caps class="q-ma-sm" :icon="history ? 'expand_less' : 'expand_more'" :label="tr('已撤销','Revoked') + ' · ' + inactive" @click="history = !history" />
    <template v-if="slug && ready">
      <div class="bar entry"><div class="col"><h2>{{ tr('公开 Maven 坐标','Public Maven coordinates') }}</h2>
        <small>{{ tr('发布需要 maven:publish 和匹配的坐标。仅站点管理员可绑定。','Requires maven:publish and a matching coordinate. Site admins manage bindings.') }}</small></div>
        <q-btn v-if="auth.isAdmin" outline no-caps color="primary" icon="add_link" :label="tr('绑定','Bind')" @click="binding()" />
      </div>
      <div v-for="ga in bindings" :key="ga" class="bar"><code class="col">{{ ga }}</code><q-btn v-if="auth.isAdmin" flat no-caps color="negative" :label="tr('解绑','Unbind')" @click="binding(ga)" /></div>
      <p v-if="!bindings.length">{{ tr('尚未绑定坐标','No coordinates assigned') }}</p>
    </template>
    <q-dialog v-model="show" persistent @hide="secret = ''">
      <q-card class="vault modal">
        <div class="bar"><q-icon :name="secret ? 'check_circle' : 'vpn_key'" color="primary" size="26px" /><h2>{{ heading }}</h2></div>
        <q-form v-if="show" class="pad" @submit="save">
          <template v-if="secret">
            <small>{{ tr('密钥只显示一次，请立即保存到密码管理器或 CI 的 Secret。','Shown once. Save this in a password manager or CI secret now.') }}</small>
            <q-input outlined readonly autogrow :model-value="secret"><template #append><q-btn round flat :icon="copied ? 'done' : 'content_copy'" :aria-label="tr('复制','Copy')" @click="copy" /></template></q-input>
          </template>
          <template v-else-if="mode === 'bind' || mode === 'unbind'">
            <small>{{ slug }} · {{ tr('解绑会立即停止该项目向此坐标写入，已有文件保持公开。','Unbinding stops writes immediately. Existing files remain public.') }}</small>
            <q-input v-model.trim="group" outlined label="Group ID" placeholder="io.github.example" :readonly="mode === 'unbind'" />
            <q-input v-model.trim="artifact" outlined label="Artifact ID" placeholder="my-library" :readonly="mode === 'unbind'" />
          </template>
          <template v-else-if="mode === 'revoke'">
            <strong>{{ name }}</strong>
            <small>{{ tr('使用此密钥的构建和客户端将立即失去访问权限。撤销后无法恢复。','Builds and clients using this credential will lose access immediately. This cannot be undone.') }}</small>
          </template>
          <template v-else>
            <q-input v-model="name" autofocus outlined maxlength="80" counter :label="tr('名称','Name')" placeholder="GitHub Actions · Release" />
            <strong>{{ tr('访问权限','Permissions') }}</strong>
            <label v-for="option in choices" :key="option.id" v-show="option.id !== 'project:auto-grant' || scopes.includes('project:create')" class="choice" :class="{ active: scopes.includes(option.id) }">
              <input v-model="scopes" type="checkbox" :value="option.id" />
              <div><b>{{ option.label }}</b><small>{{ option.id }}</small></div>
            </label>
            <small v-if="extras.length">{{ tr('保留原有权限','Other permissions retained') }} · {{ extras.join(', ') }}</small>
            <small v-if="scopes.includes('project:auto-grant')">{{ tr('已有项目可不选。新项目沿用所选权限，关闭此选项不会移除已有授权。','Existing projects are optional. New projects inherit selected permissions. Disabling this keeps existing grants.') }}</small>
            <q-select v-if="needsProject" v-model="selectedProjects" multiple use-chips :options="projects" emit-value map-options outlined :label="tr('授权项目（可多选）','Authorized projects')" />
            <small v-for="project in needsProject ? selectedProjects : []" :key="project"><router-link :to="'/admin/projects/' + project + '/edit?tab=tokens'">{{ project }} · {{ tr('管理项目令牌和 Maven 坐标','Manage project tokens and Maven coordinates') }}</router-link></small>
            <small v-if="scopes.includes('maven:publish')">{{ tr('发布的文件可匿名下载。须先由站点管理员绑定坐标。','Published files are public. A site admin must bind the coordinates first.') }}</small>
            <small v-if="id">{{ tr('保存后立即生效。密钥值保持不变，所有持有者都会获得所选权限。','Changes apply immediately to all holders. The secret stays the same.') }}</small>
          </template>
          <small v-if="error" role="alert" class="text-negative">{{ error }}</small>
          <div class="row justify-end q-gutter-sm">
            <q-btn v-if="!secret" flat no-caps :disable="busy" :label="tr('取消','Cancel')" @click="show = false" />
            <q-btn v-if="secret" type="button" no-caps color="primary" :label="tr('已安全保存','Saved securely')" @click="show = false" />
            <q-btn v-else type="submit" unelevated no-caps :color="danger ? 'negative' : 'primary'" :loading="busy" :disable="!valid" :label="action" />
          </div>
        </q-form>
      </q-card>
    </q-dialog>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useAuthStore } from '../stores/auth'
import { useI18n } from '../i18n'
import { credentialRequest, type ApiKeySummary } from '../lib/account'
const props = defineProps<{ slug?: string }>()
const auth = useAuthStore()
const { locale } = useI18n()
const tr = (zh: string, en: string) => locale.value === 'zh-CN' ? zh : en
const title = computed(() => props.slug ? tr('项目发布令牌','Project tokens') : tr('账号 API 密钥','Account API keys'))
const endpoint = computed(() => props.slug ? '/api/v1/projects/' + encodeURIComponent(props.slug) + '/publish-tokens' : '/api/v1/account/api-keys')
const keys = ref<ApiKeySummary[]>([]), bindings = ref<string[]>([])
const history = ref(false), ready = ref(false), loading = ref(false)
const inactive = computed(() => keys.value.filter(k => k.revokedAt).length)
const visible = computed(() => keys.value.filter(k => history.value || !k.revokedAt))
const show = ref(false), busy = ref(false), copied = ref(false)
const name = ref(''), secret = ref(''), error = ref(''), id = ref(''), mode = ref('create')
const group = ref(''), artifact = ref('')
const selectedProjects = ref<string[]>([])
const projects = ref<{label:string; value:string}[]>([])
const scopes = ref<string[]>([]), extras = ref<string[]>([])
const choices = computed(() => [
  ...(!props.slug ? [{ id: 'read', label: tr('读取 API 与可访问的依赖','Read API and permitted dependencies') }] : []),
  ...(auth.canPublish ? [
    ...(!props.slug ? [
      { id: 'project:create', label: tr('创建新项目','Create projects') },
      { id: 'project:write', label: tr('编辑项目与版本','Edit projects and versions') },
      { id: 'project:auto-grant', label: tr('自动授权此密钥创建的新项目','Automatically authorize projects created with this key') },
    ] : []),
    { id: 'release:write', label: tr('上传文件并发布 Mod','Upload files and publish mods') },
    { id: 'maven:publish', label: tr('发布到公开 Maven','Publish to public Maven') },
  ] : []),
  ...(props.slug ? [{ id: 'project:read', label: tr('读取项目','Read project') }, { id: 'release:publish', label: tr('请求发布（兼容旧令牌）','Request release (legacy)') }] : []),
])
watch(() => scopes.value.includes('project:create'), enabled => {
  if (!enabled) scopes.value = scopes.value.filter(s => s !== 'project:auto-grant')
})
const needsProject = computed(() => !props.slug && scopes.value.some(s => s === 'project:auto-grant' || s === 'project:write' || s === 'release:write' || s === 'maven:publish'))
const danger = computed(() => ['revoke','unbind'].includes(mode.value))
const valid = computed(() => danger.value || (mode.value === 'bind' ? group.value && artifact.value :
  name.value.trim() && (scopes.value.length || extras.value.length) && (!needsProject.value || scopes.value.includes('project:auto-grant') || selectedProjects.value.length)))
const action = computed(() => ({
  create: tr('创建','Create'), edit: tr('保存修改','Save changes'), revoke: tr('确认撤销','Revoke'),
  bind: tr('绑定坐标','Bind coordinate'), unbind: tr('确认解绑','Unbind'),
}[mode.value]))
const heading = computed(() => secret.value ? tr('保存新密钥','Save your secret') :
  ['bind','unbind'].includes(mode.value) ? action.value : title.value + ' · ' + action.value)
async function load() {
  loading.value = true
  try {
    const data = await credentialRequest<{ tokens?: ApiKeySummary[]; apiKeys?: ApiKeySummary[]; bindings?: string[] }>(endpoint.value)
    keys.value = data.tokens ?? data.apiKeys ?? []
    bindings.value = data.bindings ?? []
    ready.value = true
  } catch { error.value = tr('无法读取密钥，请确认登录状态及管理权限。','Check your login and management permissions.') }
  finally { loading.value = false }
}
watch(endpoint, () => { ready.value = false; keys.value = []; show.value = false; void load() }, { immediate: true })
function open(key?: ApiKeySummary, revoke = false) {
  mode.value = revoke ? 'revoke' : key ? 'edit' : 'create'
  id.value = key?.id ?? ''
  name.value = key?.name ?? ''
  error.value = secret.value = ''
  copied.value = false
  const previous = key?.scopes ?? [props.slug ? 'release:write' : 'read']
  selectedProjects.value = previous.filter(s => s.startsWith('bound-project:')).map(s => s.slice('bound-project:'.length))
  scopes.value = previous.filter(s => choices.value.some(o => o.id === s))
  extras.value = previous.filter(s => !scopes.value.includes(s) && !s.startsWith('bound-project:'))
  show.value = true
}
watch([needsProject,show], async ([needed]) => {
  if (!needed || !show.value || !['edit','create'].includes(mode.value)) return
  try {
    const data = await credentialRequest<{ projects: {slug:string; title:string}[] }>('/api/v1/admin/projects')
    projects.value = data.projects.map(p => ({ label: p.title + ' · ' + p.slug, value: p.slug }))
  } catch { error.value = tr('无法加载项目','Unable to load projects') }
})
function binding(ga = '') {
  mode.value = ga ? 'unbind' : 'bind'
  const parts = ga.split(':')
  group.value = parts[0]
  artifact.value = parts[1] ?? ''
  secret.value = error.value = ''
  show.value = true
}
async function copy() {
  try { await navigator.clipboard.writeText(secret.value); copied.value = true }
  catch { error.value = tr('请手动复制密钥','Copy the secret manually') }
}
async function save() {
  if (!valid.value || busy.value || secret.value) return
  busy.value = true
  error.value = ''
  try {
    const bind = ['bind', 'unbind'].includes(mode.value)
    const method = bind ? 'PUT' : mode.value === 'revoke' ? 'DELETE' : id.value ? 'PATCH' : 'POST'
    const path = bind ? '/api/v1/admin/maven/bindings' : endpoint.value + (id.value ? '/' + encodeURIComponent(id.value) : '')
    const payload = bind ? { group: group.value, artifact: artifact.value, projectSlug: mode.value === 'bind' ? props.slug : null, expectedSlug: props.slug }
      : { name: name.value.trim(), scopes: [...scopes.value, ...extras.value], projectSlugs: needsProject.value ? selectedProjects.value : undefined }
    const result = await credentialRequest<{ token?: string }>(path, { method, body: method === 'DELETE' ? undefined : JSON.stringify(payload) })
    secret.value = result.token ?? ''
    if (!secret.value) show.value = false
    await load()
  } catch { error.value = tr('操作失败，请检查权限、项目及坐标是否已被占用。','Check your permissions, project and coordinate ownership.') }
  finally { busy.value = false }
}
</script>

<style scoped>
.vault { color:var(--app-text); background:var(--app-surface); border:1px solid var(--app-border); border-radius:16px; overflow:hidden; }
.bar { display:flex; gap:12px; align-items:center; padding:18px 22px; flex-wrap:wrap; }
.entry { border-top:1px solid var(--app-border); }
.info { min-width:155px; overflow-wrap:anywhere; }
h2 { font-size:18px; line-height:1.5; margin:0; font-weight:650; }
small { display:block; color:var(--app-muted); font-size:13px; line-height:1.6; }
p { padding:0 22px 15px; color:var(--app-muted); }
.badges { display:flex; flex-wrap:wrap; gap:5px; margin-top:7px; }
.badges span { background:var(--app-surface-muted); color:var(--app-control-text); border-radius:6px; padding:3px 8px; font:12px monospace; }
.modal { width:510px; max-width:94vw; max-height:90vh; overflow:auto; }
.pad { padding:6px 22px 22px; display:grid; gap:12px; }
.choice { display:flex; gap:14px; border:1px solid var(--app-border); border-radius:10px; padding:12px; align-items:center; cursor:pointer; }
.choice.active { border-color:var(--q-primary); background:color-mix(in srgb,var(--q-primary) 7%,transparent); }
input { accent-color:var(--q-primary); width:17px; height:17px; }
a { color:var(--q-primary); }
</style>
