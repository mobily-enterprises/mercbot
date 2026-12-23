<script setup>
import { computed, onMounted, reactive, ref, watch } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import AppIconPicker from "./AppIconPicker.vue";
import AppLogic from "./AppLogic.vue";
import AppsActivity from "./AppsActivity.vue";
import { appsApi, errorText } from "./appsApi.js";
import { appsChanged } from "./usePinnedApps.js";
import { notPinnedText } from "./pinLimit.js";
import { actorName, whenText as when } from "./appRuntime.js";
import AppTile from "./AppTile.vue";
import AppUpdateDialog from "./AppUpdateDialog.vue";
import AppRenameDialog from "./AppRenameDialog.vue";
import AppProposeDialog from "./AppProposeDialog.vue";
import { dataPlace, otherApps } from "./appDataPlace.js";
import { toYaml } from "./yaml.js";
import extensions from "../mercbot/extensions.js";
import MercbotConfirmDialog from "../mercbot/MercbotConfirmDialog.vue";
import MercbotDialogFrame from "../mercbot/MercbotDialogFrame.vue";
import MercbotPill from "../mercbot/MercbotPill.vue";
import { removeQuestion } from "./appRemoval.js";
import { useReturnFocus } from "../mercbot/useReturnFocus.js";

// Behind an app (D-35): what it is, its screens (read-only source), the tables it uses, its
// versions with Restore, and the changes made through it. Code and screens are never edited here:
// the Builder changes them. The Overview ends with the parts a copy built on Mercbot adds there (extensions.js), then,
// for the home's owners and admins, Remove app (D-149), which asks first.
const props = defineProps({
  loaded: { type: Object, required: true },
  home: { type: String, required: true }
});
// "failed" carries a message for the frame's snackbar; "themed" asks the frame to show the new look;
// "narrowed", that visitor access was narrowed into a new live version. An added part may emit "failed" and
// "narrowed", which are passed on.
const emit = defineEmits(["restored", "narrowed", "failed", "themed", "ask", "removed", "updated", "said"]);
// Has updates (D-162): its template's update, offered in a dialog.
const updating = ref(false);

const tab = ref("overview");
const versions = ref([]);
// Whether older versions than those listed follow (the list comes a page at a time).
const moreVersions = ref(false);
// The tables this app uses, counted (null until they load).
const tables = ref(null);
/** The other apps that use one of this app's tables. */
const alsoUsing = (table) => otherApps(app.value, table);
const source = ref(null);
const confirm = ref(null);
useReturnFocus(() => Boolean(source.value));
useReturnFocus(() => Boolean(confirm.value));
const restoring = ref(false);
// What didn't load or didn't work, said above the tabs; `retry` reads again what didn't load (Try again).
const problem = ref("");
const retry = ref(null);
// Whether the first page of versions is in: until then the Versions tab shows their shape.
const versionsRead = ref(false);

const app = computed(() => props.loaded.app);
const definition = computed(() => props.loaded.definition);
const screens = computed(() => Object.entries(definition.value?.screens || {}));
// The app's named formulas (D-78), which every formula of it can call.
const formulas = computed(() => Object.entries(definition.value?.formulas || {}));
// Parts that still point at a removed field are skipped when the app runs.
const hidden = computed(() => (JSON.stringify(definition.value || {}).match(/\bf_[0-9a-z]{16}\b/gu) || []).length);

function failed(error, fallback, again = null) {
  problem.value = errorText(error, fallback);
  retry.value = again;
}
async function load() {
  problem.value = "";
  retry.value = null;
  try {
    const [versionList, tableList] = await Promise.all([appsApi.versions(app.value.slug), appsApi.tables({ app: app.value.id })]);
    versions.value = versionList.versions;
    moreVersions.value = versionList.more;
    tables.value = tableList.tables;
    versionsRead.value = true;
  } catch (error) {
    failed(error, "Details couldn't load.", load);
  }
}
async function olderVersions() {
  problem.value = "";
  retry.value = null;
  try {
    const older = await appsApi.versions(app.value.slug, versions.value.at(-1)?.id);
    versions.value = [...versions.value, ...older.versions];
    moreVersions.value = older.more;
  } catch (error) {
    failed(error, "The older versions couldn't load.", olderVersions);
  }
}
/** Try again: what didn't load, read again. */
async function tryAgain() {
  if (retry.value) await retry.value();
}
watch(() => app.value?.id, load, { immediate: true });

const paths = usePaths();

// The added parts that are for this person, asked once.
const parts = ref([]);
onMounted(async () => {
  const answers = await Promise.all(extensions.appParts.map((part) => (part.visible ? part.visible().catch(() => false) : true)));
  parts.value = extensions.appParts.filter((_part, at) => answers[at]);
});

// This app's own colour and spacing; empty means the home's.
const look = reactive({ color: "", density: "" });
const savingLook = ref(false);
watch(() => app.value?.id, () => Object.assign(look, { color: app.value?.themeOverride?.color || "", density: app.value?.themeOverride?.density || "" }), { immediate: true });
async function saveLook() {
  if (savingLook.value) return;
  savingLook.value = true;
  try {
    await appsApi.setAppTheme(app.value.slug, { color: look.color.trim() || undefined, density: look.density || undefined });
    emit("themed");
  } catch (error) {
    emit("failed", errorText(error, "The look couldn't be saved."));
  } finally {
    savingLook.value = false;
  }
}

// The app's picture and colour on its tile (D-141), chosen in the picker.
const picking = ref(false);
const renaming = ref(false);
const savingIcon = ref(false);
async function saveIcon(look) {
  savingIcon.value = true;
  try {
    await appsApi.setAppIcon(app.value.slug, look);
    picking.value = false;
    appsChanged();
    emit("themed");
  } catch (error) {
    emit("failed", errorText(error, "The picture couldn't be saved."));
  } finally {
    savingIcon.value = false;
  }
}

const by = (version) => actorName(version.by, "");

// Pinning it to the sidebar from the app itself, as BotApp Center's tile menu does (D-35): the home's pins, the same for
// everyone in it, read as the panel opens (null until then, or when they couldn't be read: nothing shown), each pin
// added after the others. Its owners and admins pin and unpin (2026-12-07); a member sees whether it's pinned.
const pins = ref(null);
appsApi.list().then((answer) => {
  pins.value = (answer.pins || []).map(String);
}).catch(() => {});
const pinnedHere = computed(() => Boolean(pins.value?.includes(String(app.value.id))));
const pinning = ref(false);
async function togglePin() {
  if (pinning.value || !pins.value) return;
  const id = String(app.value.id);
  const unpin = pinnedHere.value;
  pinning.value = true;
  try {
    pins.value = (await appsApi.setPins(unpin ? pins.value.filter((pin) => pin !== id) : [...pins.value, id])).pins.map(String);
    appsChanged();
    // The server keeps the first MOST_PINS of the pins it's sent: one it dropped isn't said to be pinned.
    if (!unpin && !pins.value.includes(id)) emit("failed", notPinnedText(app.value.name));
    else emit("said", unpin ? `${app.value.name} is no longer pinned to the sidebar.` : `${app.value.name} is pinned to the sidebar.`);
  } catch (error) {
    emit("failed", errorText(error, "Pinning didn't work."));
  } finally {
    pinning.value = false;
  }
}

// Proposing it to BotApps (D-300): owners and admins, when this copy sends proposals (`canPropose`); its latest
// proposal, as the app's details read it and then as the dialog sends one.
const proposing = ref(false);
const proposal = ref(null);
watch(() => props.loaded.proposal, (latest) => {
  proposal.value = latest || null;
}, { immediate: true });
function proposed(latest) {
  proposal.value = latest;
}
function askAboutProposal(about) {
  proposing.value = false;
  emit("ask", about);
}

// Removing the app (D-149): owners and admins, once they've confirmed; the frame then leaves for Apps.
const removing = ref(false);
async function removeApp() {
  try {
    await appsApi.removeApp(app.value.slug);
    appsChanged();
    emit("removed", app.value.name);
  } catch (error) {
    emit("failed", errorText(error, "It couldn't be removed."));
  }
}

async function restore() {
  restoring.value = true;
  try {
    const result = await appsApi.restore(app.value.slug, confirm.value.id);
    confirm.value = null;
    await load();
    emit("restored", result);
  } catch (error) {
    // The dialog closes, so the reason shows in the panel's place for what didn't work rather than behind it.
    confirm.value = null;
    failed(error, "Restoring didn't work. Try again.");
  } finally {
    restoring.value = false;
  }
}
</script>

<template>
  <div class="app-details">
    <v-tabs v-model="tab" density="compact" color="primary" show-arrows>
      <v-tab value="overview">Overview</v-tab>
      <v-tab value="screens">Screens</v-tab>
      <v-tab value="data">Data</v-tab>
      <v-tab value="logic">Logic</v-tab>
      <v-tab value="versions">Versions</v-tab>
      <v-tab value="activity">Activity</v-tab>
    </v-tabs>
    <v-alert v-if="problem" type="error" variant="tonal" density="compact" class="ma-3" data-testid="app-details-problem">
      {{ problem }}
      <template v-if="retry" #append><v-btn variant="text" size="small" @click="tryAgain">Try again</v-btn></template>
    </v-alert>
    <v-alert v-if="hidden" type="warning" variant="tonal" density="compact" class="ma-3">
      {{ hidden }} part{{ hidden === 1 ? "" : "s" }} of this app {{ hidden === 1 ? "uses" : "use" }} a removed field and {{ hidden === 1 ? "is" : "are" }} hidden. Ask the Builder to tidy the app.
    </v-alert>

    <div class="pa-4">
      <template v-if="tab === 'overview'">
        <div class="mb-text-12 text-on-surface-variant">Name</div>
        <div class="d-flex align-center flex-wrap ga-2 mb-3">
          <span>{{ app.name }}</span>
          <v-btn v-if="loaded.canManage && app.kind !== 'view'" size="small" variant="text" data-testid="app-rename" @click="renaming = true">Rename</v-btn>
        </div>
        <AppRenameDialog :app="renaming ? app : null" @close="renaming = false" @renamed="() => { renaming = false; emit('themed'); }" />
        <template v-if="pins">
          <div class="mb-text-12 text-on-surface-variant">Sidebar</div>
          <div class="d-flex align-center flex-wrap ga-2 mb-3">
            <span>{{ pinnedHere ? "Pinned" : "Not pinned" }}</span>
            <v-btn v-if="loaded.canManage" size="small" variant="text" :prepend-icon="pinnedHere ? '$keepOffFilled' : '$keepFilled'" v-pending="pinning" data-testid="app-pin" @click="togglePin">{{ pinnedHere ? "Unpin from sidebar" : "Pin to sidebar" }}</v-btn>
          </div>
        </template>
        <div class="mb-text-12 text-on-surface-variant">Address</div>
        <div class="mb-3 app-details__address" data-testid="app-address">{{ paths.page(`/apps/${app.slug}`) }}</div>
        <div class="mb-text-12 text-on-surface-variant">Live version</div>
        <div class="mb-3">{{ loaded.version && !loaded.version.draft ? `Version ${loaded.version.number}${loaded.version.summary ? ` · ${loaded.version.summary}` : ""}` : "Not published yet" }}</div>
        <template v-if="app.draftVersionId">
          <div class="mb-text-12 text-on-surface-variant">Draft</div>
          <div class="mb-3"><router-link :to="paths.page(`/apps/${app.slug}?version=draft`)" replace>Preview the draft</router-link></div>
        </template>
        <div class="mb-text-12 text-on-surface-variant">Screens</div>
        <div class="mb-4">{{ screens.length }}</div>
        <template v-if="app.templateKey">
          <div class="mb-text-12 text-on-surface-variant">Template</div>
          <div class="mb-3" data-testid="app-template-state">
            {{ app.forked ? "Forked: it keeps your changes; the Builder can merge its template's updates when you choose." : "As its template made it: when the template improves, you choose when to update." }}
          </div>
          <template v-if="app.templateUpdate">
            <MercbotPill v-if="loaded.canManage" class="mb-4" data-testid="app-has-updates" @click="updating = true">
              <v-icon icon="$sync" size="16" aria-hidden="true" />Has updates!
            </MercbotPill>
            <div v-else class="mb-4 text-on-surface-variant">Its template has updates: an owner or admin can update it.</div>
          </template>
          <AppUpdateDialog :app="updating ? app : null" @close="updating = false" @updated="(message) => { updating = false; emit('updated', message); }" @failed="(message) => { updating = false; emit('failed', message); }" />
        </template>

        <v-divider class="mb-3" />
        <div class="mb-text-12 text-on-surface-variant mb-2">Picture</div>
        <div class="d-flex align-center ga-3 mb-4">
          <AppTile :icon="app.icon" :color="app.color" :picture="app.picture" :size="48" />
          <v-btn size="small" variant="text" @click="picking = true">Change</v-btn>
        </div>
        <AppIconPicker v-model:open="picking" :name="app.name" :slug="app.slug" :icon="app.icon" :color="app.color" :picture="app.picture" :saving="savingIcon" @save="saveIcon" @failed="(message) => emit('failed', message)" />
        <v-divider class="mb-3" />
        <div class="mb-text-12 text-on-surface-variant">Look</div>
        <div class="mb-2">The home's look (BotApp Center → Look), with this app's own colour and spacing if you set them.</div>
        <div v-if="!loaded.canManage" class="mb-4 text-on-surface-variant">An owner or admin of the home can change its look.</div>
        <template v-else>
          <!-- The colour's label is one word, and what to write in it the field's helper text, so neither is cut in the
               panel's width (docs/ui-style.md, section 12: nothing cut). -->
          <div class="d-flex flex-wrap align-start ga-2 mb-2">
            <v-text-field v-model="look.color" label="Colour" hint="e.g. #1E5BD8; empty: the home's, or the app's own" persistent-hint variant="outlined" density="compact" class="w-100 app-details__colour" :disabled="savingLook" />
            <v-select v-model="look.density" :items="[{ value: '', title: 'The home’s spacing' }, { value: 'comfortable', title: 'Comfortable' }, { value: 'compact', title: 'Compact' }]" label="Spacing" variant="outlined" density="compact" hide-details :disabled="savingLook" />
          </div>
          <div class="d-flex justify-end mb-4">
            <MercbotPill v-pending="savingLook" tone="dark" @click="saveLook">Save look</MercbotPill>
          </div>
        </template>
        <template v-for="(part, at) in parts" :key="at">
          <v-divider class="mb-3" />
          <component :is="part.component" :loaded="loaded" :home="home" @narrowed="(result) => emit('narrowed', result)" @failed="(message) => emit('failed', message)" />
        </template>
        <template v-if="loaded.canManage">
          <template v-if="loaded.canPropose">
            <v-divider class="mb-3" />
            <div class="mb-text-12 text-on-surface-variant">BotApps</div>
            <div class="mb-2">Offer it to BotApps, where Mercbot's ready-made apps are kept.</div>
            <div v-if="proposal" class="d-flex align-center flex-wrap ga-2 mb-2" data-testid="app-proposal">
              <span>Proposed {{ when(proposal.at) }}</span>
              <a :href="proposal.url" target="_blank" rel="noopener">See it on GitHub</a>
            </div>
            <v-btn size="small" variant="text" class="ml-n2 mb-4" data-testid="app-propose" @click="proposing = true">Propose to BotApps</v-btn>
            <AppProposeDialog :app="proposing ? app : null" @close="proposing = false" @proposed="proposed" @ask="askAboutProposal" />
          </template>
          <v-divider class="mb-3" />
          <div class="mb-text-12 text-on-surface-variant">Remove</div>
          <div class="mb-2">It leaves BotApp Center and the sidebar; its records stay, and it comes back as it was from Removed, in BotApp Center.</div>
          <v-btn size="small" variant="text" color="error" prepend-icon="$archive" class="ml-n2" @click="removing = true">Remove app</v-btn>
          <MercbotConfirmDialog v-model="removing" v-bind="removeQuestion(app)" @confirm="removeApp" />
        </template>
      </template>

      <template v-else-if="tab === 'screens'">
        <v-list density="compact" class="pa-0">
          <v-list-item v-for="[key, screen] in screens" :key="key" :title="key" :subtitle="`${(screen.content || []).length} parts · ${Object.keys(screen.data || {}).length} queries`">
            <template #append><v-btn size="small" variant="text" @click="source = { key, screen }">View source</v-btn></template>
          </v-list-item>
        </v-list>
      </template>

      <template v-else-if="tab === 'data'">
        <v-skeleton-loader v-if="!tables && !problem" type="list-item-two-line" />
        <div v-else-if="!tables?.length" class="text-on-surface-variant">This app doesn't use any tables.</div>
        <template v-else>
          <p class="mb-2" data-testid="app-data-place">{{ dataPlace(app, tables) }}</p>
          <v-list density="compact" class="pa-0">
            <v-list-item v-for="table in tables" :key="table.id" :title="table.label" :to="paths.page(`/apps/data/${table.key}`)" class="app-details__table">
              <v-list-item-subtitle>{{ table.key }} · {{ table.count ?? "—" }} records</v-list-item-subtitle>
              <v-list-item-subtitle v-if="alsoUsing(table).length">Also used by {{ alsoUsing(table).join(", ") }}</v-list-item-subtitle>
            </v-list-item>
          </v-list>
        </template>
      </template>

      <template v-else-if="tab === 'logic'">
        <div v-if="formulas.length" class="mb-4" data-testid="app-named-formulas">
          <div class="mb-text-12 text-on-surface-variant mb-1">Formulas</div>
          <v-list density="compact" class="pa-0">
            <v-list-item v-for="[name, entry] in formulas" :key="name" :title="`${name}(${(entry.params || []).join(', ')})`" :subtitle="entry.formula" />
          </v-list>
        </div>
        <AppLogic :slug="app.slug" @ask="(about) => emit('ask', about)" @failed="(message) => emit('failed', message)" />
      </template>

      <template v-else-if="tab === 'versions'">
        <v-skeleton-loader v-if="!versionsRead && !problem" type="list-item-two-line@3" />
        <v-list v-else density="compact" class="pa-0">
          <v-list-item v-for="version in versions" :key="version.id" :title="version.draft ? 'Draft' : `Version ${version.number}${version.live ? ' · live' : ''}`" :subtitle="[version.summary, by(version), when(version.publishedAt || version.updatedAt)].filter(Boolean).join(' · ')">
            <template #append>
              <v-btn v-if="!version.draft && !version.live" size="small" variant="text" @click="confirm = version">Restore</v-btn>
            </template>
          </v-list-item>
        </v-list>
        <v-btn v-if="moreVersions" variant="text" size="small" class="mt-1" @click="olderVersions">Older versions</v-btn>
      </template>

      <AppsActivity v-else :app="app.id" compact />
    </div>

    <MercbotDialogFrame :open="Boolean(source)" :title="source?.key || ''" :width="760" @close="source = null">
      <pre v-if="source" class="app-details__source">{{ toYaml(source.screen) }}</pre>
    </MercbotDialogFrame>

    <MercbotDialogFrame :open="Boolean(confirm)" :title="`Restore version ${confirm?.number ?? ''}?`" :width="440" @close="confirm = restoring ? confirm : null">
      <p class="app-details__confirm">It becomes a new live version; nothing is lost.</p>
      <template #actions>
        <MercbotPill @click="confirm = null">Cancel</MercbotPill>
        <MercbotPill v-pending="restoring" tone="dark" @click="restore">Restore</MercbotPill>
      </template>
    </MercbotDialogFrame>
  </div>
</template>

<style scoped>
/* The colour's helper text wraps and is never cut off (Vuetify's message box hides what overflows it). */
.app-details__colour :deep(.v-input__details) {
  overflow: visible;
}
.app-details__colour :deep(.v-messages__message) {
  line-height: 16px;
}
/* App details' own words are ordinary UI text, 13px, and each fact's name a 12px caption over it (docs/ui-style.md,
   section 2), where the drawer's would be 16. */
.app-details {
  font-size: 13px;
  line-height: 18px;
}
.app-details__address {
  overflow-wrap: anywhere;
}
/* A table's name reads as the row's title, never as a browser-blue link. */
.app-details__table :deep(.v-list-item-title) {
  color: rgb(var(--v-theme-on-surface));
  font-weight: 600;
}
.app-details__source {
  margin: 0;
  font-size: 12px;
  line-height: 16px;
  white-space: pre-wrap;
}
.app-details__confirm {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
