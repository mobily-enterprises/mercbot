<script setup>
import MercbotPill from "../mercbot/MercbotPill.vue";
import { computed, onMounted, ref } from "vue";
import AppTile from "./AppTile.vue";
import { appsApi, errorText } from "./appsApi.js";
import { SCRIPT_KIND, whenText } from "./appRuntime.js";
import { failedCount, lastRunLine, scriptCount, scriptGroups } from "./scriptsList.js";
import { useOpenApp } from "./useOpenApps.js";

// The Apps home's Scripts tab (D-35): every script in the home, grouped by its app, with what it does, its kind and its
// last run, and the web addresses scripts may call. Each app is a closed expansion panel, its name and how many scripts
// it has, and how many failed when they last ran (in the error colour), listing its scripts once opened, with Open <app> (D-202) above them; every app's scripts come in the one read. Owners and admins edit the
// addresses and their secret headers (API keys); a stored secret is never shown again, only its name.
const openApp = useOpenApp();
const emit = defineEmits(["notify"]);

const scripts = ref(null);
// The scripts didn't load: said in the tab, with Try again, rather than a skeleton that never ends.
const problem = ref("");
const groups = computed(() => scriptGroups(scripts.value || []));
// The apps opened, by slug: none at first.
const open = ref([]);
const entries = ref([]);
const canManage = ref(false);
const saving = ref(false);

// Each address: its origin and headers. A stored header is `kept`: left empty, its secret stays. `unreadable`: this server
// can't read its secret headers (no vault key, or another one than they were saved with), which the card says.
const toEntry = (item) => ({
  origin: item.origin,
  headers: item.secretHeaders.map((name) => ({ name, value: "", kept: true })),
  unreadable: Boolean(item.secretHeadersUnavailable)
});

async function load() {
  problem.value = "";
  try {
    const result = await appsApi.homeScripts();
    scripts.value = result.scripts;
    entries.value = result.webAccess.map(toEntry);
    canManage.value = result.canManage;
  } catch (error) {
    problem.value = errorText(error, "The scripts couldn't load. Try again.");
  }
}

async function save() {
  saving.value = true;
  try {
    const body = entries.value.filter((entry) => entry.origin.trim()).map((entry) => ({ origin: entry.origin.trim(), headers: Object.fromEntries(entry.headers.filter((header) => header.name.trim()).map((header) => [header.name.trim(), header.kept && !header.value ? null : header.value])) }));
    entries.value = (await appsApi.setWebAccess(body)).webAccess.map(toEntry);
    emit("notify", "Saved. Scripts can call these addresses.");
  } catch (error) {
    emit("notify", errorText(error, "That couldn't be saved."), "error");
  } finally {
    saving.value = false;
  }
}
onMounted(load);
</script>

<template>
  <div class="apps-scripts">
    <v-alert v-if="problem" type="error" variant="tonal" density="compact" data-testid="scripts-problem">
      {{ problem }}
      <template #append><v-btn variant="text" size="small" @click="load">Try again</v-btn></template>
    </v-alert>
    <v-skeleton-loader v-else-if="!scripts" type="list-item-two-line@4" />
    <template v-else>
      <v-expansion-panels v-if="groups.length" v-model="open" multiple flat class="apps-scripts__apps">
        <v-expansion-panel v-for="group in groups" :key="group.app.slug" :value="group.app.slug" class="apps-scripts__group">
          <v-expansion-panel-title class="apps-scripts__app" :data-testid="`scripts-group-${group.app.slug}`">
            <AppTile :icon="group.app.icon || 'apps'" :color="group.app.color || 'secondary'" :picture="group.app.picture || null" :size="24" />
            <span class="apps-scripts__app-name">{{ group.app.name }}</span>
            <span class="apps-scripts__count">
              {{ scriptCount(group.scripts.length) }}<span v-if="failedCount(group.scripts)" class="apps-scripts__failed"> · {{ failedCount(group.scripts) }} failed</span>
            </span>
          </v-expansion-panel-title>
          <v-expansion-panel-text>
            <v-btn variant="text" size="small" append-icon="$chevronRight" :data-testid="`scripts-app-${group.app.slug}`" @click="openApp(group.app)">Open {{ group.app.name }}</v-btn>
            <ul class="apps-scripts__rows" :aria-label="`Scripts of ${group.app.name}`">
              <li v-for="script in group.scripts" :key="script.id" class="apps-scripts__row">
                <div class="apps-scripts__what">
                  <span class="apps-scripts__summary">{{ script.summary }}</span>
                  <code class="apps-scripts__key">{{ script.key }}</code>
                </div>
                <div class="apps-scripts__meta">
                  <v-chip size="small" variant="tonal">{{ SCRIPT_KIND[script.kind] }}</v-chip>
                  <span
                    class="apps-scripts__run"
                    :class="{ 'apps-scripts__run--failed': lastRunLine(script).failed }"
                    :title="script.lastRun ? whenText(script.lastRun.at) : undefined"
                  >
                    <v-icon v-if="lastRunLine(script).failed" icon="$error" size="16" />{{ lastRunLine(script).text }}
                  </span>
                </div>
              </li>
            </ul>
          </v-expansion-panel-text>
        </v-expansion-panel>
      </v-expansion-panels>
      <div v-if="!scripts.length" class="text-on-surface-variant mb-6">No scripts yet. Ask the Builder for logic that formulas can't express: it writes scripts with tests, and you'll find them here and in each app's Logic tab.</div>

      <h2 class="apps-scripts__heading mb-1">Web addresses scripts may call</h2>
      <div class="text-on-surface-variant mb-3">Only https addresses on this list, never private networks. A secret header, such as an API key, is added by Mercbot when a script calls; scripts never see it, and it isn't shown again here.</div>
      <v-card v-for="(entry, index) in entries" :key="index" flat class="pa-3 mb-3">
        <div class="d-flex ga-2 align-center">
          <v-text-field v-model="entry.origin" label="Address (e.g. https://api.example.com)" variant="outlined" density="compact" hide-details :disabled="!canManage" />
          <v-btn v-if="canManage" variant="text" size="small" @click="entries.splice(index, 1)">Remove</v-btn>
        </div>
        <div v-if="entry.unreadable" class="apps-scripts__unreadable mt-2" data-testid="web-secrets-unreadable">
          <v-icon icon="$warning" size="16" aria-hidden="true" />
          Its secret headers can't be read on this server: its vault isn't set up with the key they were saved with. Whoever runs this copy of Mercbot sets that key (MERCBOT_VAULT_KEY).
        </div>
        <div v-for="(header, headerIndex) in entry.headers" :key="headerIndex" class="d-flex ga-2 align-center mt-2">
          <v-text-field v-model="header.name" label="Header" variant="outlined" density="compact" hide-details :disabled="!canManage || header.kept" />
          <v-text-field v-model="header.value" :label="header.kept ? 'Secret kept (type to replace)' : 'Secret value'" type="password" variant="outlined" density="compact" hide-details autocomplete="new-password" :disabled="!canManage" />
          <v-btn v-if="canManage" variant="text" size="small" @click="entry.headers.splice(headerIndex, 1)">Remove</v-btn>
        </div>
        <v-btn v-if="canManage" variant="text" size="small" class="mt-2" @click="entry.headers.push({ name: '', value: '', kept: false })">Add a secret header</v-btn>
      </v-card>
      <div v-if="!entries.length" class="text-on-surface-variant mb-3">None yet: scripts can't call outside services.</div>
      <div v-if="canManage" class="d-flex ga-2">
        <v-btn variant="text" @click="entries.push({ origin: '', headers: [] })">Add an address</v-btn>
        <MercbotPill tone="dark" :disabled="saving" @click="save">{{ saving ? "Saving…" : "Save" }}</MercbotPill>
      </div>
      <div v-else class="text-on-surface-variant">Only the home's owners and admins can change this list.</div>
    </template>
  </div>
</template>

<style scoped>
.apps-scripts {
  max-width: 960px;
}

/* The apps, one panel each on the page's surface, a line between two, as a list's rows are. */
.apps-scripts__apps {
  margin-bottom: 24px;
}

.apps-scripts__group {
  background: transparent;
}

.apps-scripts__group + .apps-scripts__group {
  border-top: 1px solid rgb(var(--v-theme-outline-variant));
}

/* Vuetify's own line between panels, in its border colour, gives way to the one above. */
.apps-scripts__group::after {
  display: none;
}

/* Each app's button: its tile, name and count on one 56px line, the panel's chevron at its end. */
.apps-scripts__app {
  gap: 10px;
  min-height: 56px;
  padding: 8px 12px;
  border-radius: 12px;
}

.apps-scripts__app:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: -2px;
}

.apps-scripts__app-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.apps-scripts__count {
  flex: none;
  margin-inline-start: auto;
  padding-inline-end: 8px;
  font-size: 12px;
  line-height: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
}

/* Scripts whose last run failed, counted on their app's button in the error colour, as their rows say Failed. */
.apps-scripts__failed {
  color: rgb(var(--v-theme-error));
}

.apps-scripts__group :deep(.v-expansion-panel-text__wrapper) {
  padding: 0 0 16px;
}

/* An app's name heads its scripts, as a list's names are: 15px at 600 (docs/ui-style.md, section 2). */
.apps-scripts__app-name {
  font-size: 15px;
  font-weight: 600;
  line-height: 20px;
}

/* The page's section title, 18px at 600. */
.apps-scripts__heading {
  font-size: 18px;
  line-height: 24px;
  font-weight: 600;
}

.apps-scripts__rows {
  margin: 4px 0 0;
  padding: 0;
  list-style: none;
  border-radius: 12px;
  background: rgb(var(--v-theme-surface-container-low));
}

.apps-scripts__row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
}

.apps-scripts__row + .apps-scripts__row {
  border-top: 1px solid rgb(var(--v-theme-outline-variant));
}

.apps-scripts__what {
  display: flex;
  flex: 1 1 320px;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.apps-scripts__summary {
  font-size: 14px;
  line-height: 20px;
}

.apps-scripts__key {
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.apps-scripts__meta {
  display: flex;
  flex: none;
  gap: 12px;
  align-items: center;
}

.apps-scripts__run {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  min-width: 120px;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
  white-space: nowrap;
}

.apps-scripts__unreadable {
  display: flex;
  gap: 6px;
  align-items: flex-start;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.apps-scripts__run--failed {
  color: rgb(var(--v-theme-error));
}
</style>
