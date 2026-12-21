<template>
  <q-page class="page-shell q-py-xl">
    <nav v-if="auth.canPublish" class="row q-gutter-sm q-mb-md">
      <q-btn no-caps outline color="primary" icon="public" :label="zh ? '公开仓库' : 'Public repository'" href="#public-repo" />
      <q-btn no-caps outline color="primary" icon="lock_open" :label="zh ? '站内发布' : 'LunaPost releases'" href="#site-repo" />
    </nav>
    <MavenRepository v-for="site in repositories" :id="site ? 'site-repo' : 'public-repo'" :key="String(site)" :developer="site" class="repository" />
  </q-page>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import { useI18n } from '../i18n'
import MavenRepository from '../components/MavenRepository.vue'

const auth = useAuthStore()
const route = useRoute()
const { locale } = useI18n()
const zh = computed(() => locale.value === 'zh-CN')
const repositories = computed(() => auth.canPublish ? [false, true] : [false])
watch(() => auth.canPublish, enabled => {
  if (enabled && route.query.repo === 'lunapost') {
    requestAnimationFrame(() => document.getElementById('site-repo')?.scrollIntoView())
  }
}, { immediate: true, flush: 'post' })
</script>

<style scoped>
.page-shell { max-width:1280px; }
.repository { scroll-margin-top:90px; }
.repository + .repository { margin-top:40px; }
</style>
