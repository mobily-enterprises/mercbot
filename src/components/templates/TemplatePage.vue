<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { useAuthStore } from "@jskit-ai/auth-web/client";
import ShellUpButton from "@jskit-ai/shell-web/client/components/ShellUpButton";
import { useShellAppBar } from "@jskit-ai/shell-web/client/composables/useShellAppBar";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import iconUrl from "../../../favicon.svg";
import extensions from "../mercbot/extensions.js";
import MercbotPill from "../mercbot/MercbotPill.vue";
import { saidByServer } from "../mercbot/accountApi.js";
import TemplateAvatar from "./TemplateAvatar.vue";
import TemplateContents from "./TemplateContents.vue";
import TemplateTested from "./TemplateTested.vue";
import { templatesApi } from "./templatesApi.js";

// A template's page: who made it, what it's for, and everything it would give a bot. Its bar
// has the shell's Up arrow, to the gallery or wherever the person came from. Under a team template's badge, someone
// signed in also sees the parts a copy built on Mercbot adds there (extensions.js) that are for them.
useShellAppBar();
const route = useRoute();
const paths = usePaths();
const auth = useAuthStore();
const template = ref(null);
const failed = ref("");
const parts = ref([]);

// Asked only once someone signed in reads one of the team's templates: whether each added part is for them.
watch(() => template.value?.team && auth.authenticated && template.value.slug, async (slug) => {
  if (!slug) return;
  const answers = await Promise.all(extensions.templateParts.map((part) => (part.visible ? part.visible().catch(() => false) : true)));
  parts.value = extensions.templateParts.filter((_part, at) => answers[at]);
});

// A template that isn't there says so; any other failure says it couldn't be loaded, with Try again.
const MISSING = "There's no bot template here.";
const retryable = computed(() => Boolean(failed.value) && failed.value !== MISSING);
async function load() {
  failed.value = "";
  try {
    template.value = await templatesApi.template(String(route.params.slug || ""));
  } catch (error) {
    failed.value = error?.status === 404 ? MISSING : saidByServer(error, "This template couldn't be loaded.");
  }
}
onMounted(load);
</script>

<template>
  <div class="mb-tpage">
    <header class="mb-tpage__bar">
      <ShellUpButton />
      <router-link :to="paths.page('/', { surface: 'start' })" class="mb-tpage__brand"><img :src="iconUrl" alt="" width="28" height="28"> Mercbot</router-link>
    </header>
    <main class="mb-tpage__main">
      <v-alert v-if="retryable" class="mb-tpage__problem" type="error" variant="tonal" density="compact">
        {{ failed }}
        <template #append><v-btn variant="text" size="small" @click="load">Try again</v-btn></template>
      </v-alert>
      <p v-else-if="failed" class="mb-tpage__note">
        {{ failed }}
        <router-link :to="paths.page('/', { surface: 'templates' })">See every bot template</router-link>
      </p>
      <!-- While it's read: the head's shape (picture, name, byline, Add) and the contents' menu and panel, so nothing jumps. -->
      <div v-else-if="!template" class="mb-tpage__loading">
        <v-skeleton-loader class="mb-tpage__head mb-tpage__skeleton" type="avatar, heading, text, button" loading-text="Loading the template" />
        <v-skeleton-loader type="paragraph, paragraph" loading-text="" aria-hidden="true" />
      </div>
      <template v-else>
        <section class="mb-tpage__head">
          <TemplateAvatar :template="template" :size="96" />
          <h1 class="mb-tpage__name">{{ template.name }}</h1>
          <p class="mb-tpage__by">
            by {{ template.creator }}
            <v-icon v-if="template.team" icon="$verified" size="16" class="mb-tpage__verified" role="img" aria-hidden="false" aria-label="Made by Mercbot" />
          </p>
          <p class="mb-tpage__description">{{ template.description }}</p>
          <!-- Straight into Mercbot with it chosen, where Add bots shows all of it before anything is added (D-43). -->
          <MercbotPill tone="dark" class="mb-tpage__add" :to="{ path: paths.page('/', { surface: 'start' }), query: { template: template.slug } }">Add to Mercbot</MercbotPill>
          <!-- Only the Mercbot team's templates are checked end to end, and only a passed check shows (D-43, D-79). -->
          <p v-if="template.team && template.tested" class="mb-tpage__tested"><TemplateTested :template="template" /></p>
          <component :is="part.component" v-for="(part, at) in parts" :key="at" :template="template" />
        </section>
        <TemplateContents :template="template" />
      </template>
    </main>
  </div>
</template>

<style scoped>
.mb-tpage {
  min-height: 100vh;
  background: rgb(var(--v-theme-background));
  color: rgb(var(--v-theme-on-surface));
}

.mb-tpage__bar {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 56px;
  padding: 0 24px;
}

.mb-tpage__brand {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: inherit;
  font-size: 15px;
  font-weight: 600;
  text-decoration: none;
}

.mb-tpage__brand img {
  border-radius: 8px;
}

.mb-tpage__main {
  max-width: 860px;
  margin: 0 auto;
  padding: 16px 24px 80px;
}

.mb-tpage__head {
  display: flex;
  flex-direction: column;
  align-items: center;
  margin: 24px 0 32px;
  text-align: center;
}

/* A page's title (docs/ui-style.md, section 2): 22px at 600. */
.mb-tpage__name {
  margin: 16px 0 2px;
  font-size: 22px;
  font-weight: 600;
  line-height: 28px;
}

.mb-tpage__by {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin: 0;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-tpage__verified {
  color: rgb(var(--v-theme-link));
}

.mb-tpage__description {
  max-width: 520px;
  margin: 12px 0 20px;
  font-size: 14px;
  line-height: 22px;
}

.mb-tpage__tested {
  margin: 12px 0 0;
}

.mb-tpage__problem {
  margin-top: 12px;
}

.mb-tpage__skeleton {
  background: transparent;
}

.mb-tpage__note {
  margin: 12px 0 0;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
