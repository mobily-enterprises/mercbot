<script setup>
import MercbotAvatar from "../mercbot/MercbotAvatar.vue";
import MercbotDialogFrame from "../mercbot/MercbotDialogFrame.vue";
import MercbotPill from "../mercbot/MercbotPill.vue";
import { computed, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { leaveNotice } from "./appEmbed.js";
import { appsApi, errorText } from "./appsApi.js";
import AppTile from "./AppTile.vue";
import { TEMPLATE_AUDIENCES, matchesTemplate } from "./templateFilter.js";
import { useOpenApp } from "./useOpenApps.js";
import { appsChanged } from "./usePinnedApps.js";
import { MOST_PINS } from "@local/apps/shared";
import { PINS_FULL } from "./pinLimit.js";
import { useReturnFocus } from "../mercbot/useReturnFocus.js";
import { joinNames } from "../mercbot/chatView.js";

// Ready-made apps (D-35, stage 3). Installing one adds its tables (reusing any this home already
// has) and publishes the app at once, ready to use, offering to pin it (D-293); one whose draft
// needs the Builder, or whose tests fail, stays a draft. Owners and admins install; anyone can ask
// the Builder to install and adapt one.
const emit = defineEmits(["notify"]);
const route = useRoute();
const router = useRouter();
const paths = usePaths();
const openApp = useOpenApp();
const templates = ref([]);
// The shared tables every home builds on (D-130): what each is for, what it links to, and whether this home has it.
const sharedTables = ref([]);
const canManage = ref(false);
const loading = ref(true);
// The ready-made apps couldn't be read: said in the tab, with Try again, never "No ready-made apps match".
const problem = ref("");
const installing = ref("");

// The kind of use and the words looked for are in the address, so coming back to the tab keeps them.
const audience = computed({
  get: () => String(route.query.audience || "all"),
  set: (value) => router.replace({ query: { ...route.query, audience: value === "all" ? undefined : value } })
});
const search = computed({
  get: () => String(route.query.q || ""),
  set: (value) => router.replace({ query: { ...route.query, q: value || undefined } })
});
const countOf = (key) => templates.value.filter((template) => key === "all" || template.audiences.includes(key)).length;
const shown = computed(() => templates.value.filter((template) => matchesTemplate(template, audience.value, search.value)));
const ABILITIES = Object.freeze({
  lines: "Line items",
  board: "Board",
  calendar: "Calendar",
  timeline: "Timeline",
  public: "Public page",
  sends: "Sends email",
  private: "Private details"
});
// Someone who can't install a template asks the Builder to, in their chat with it, the request begun (a message they'd
// begun there stays, D-235).
async function askToInstall(template) {
  try {
    const { builder } = await appsApi.builder();
    const { askInChat } = await import("./askInChat.js");
    await askInChat(router, { chat: paths.page("/"), botId: String(builder.id), line: `Please install the ready-made app ${template.name} for this home. `, keep: true });
  } catch (error) {
    emit("notify", errorText(error, "The Builder's chat couldn't open."), "error");
  }
}

// A card's tables as the home will see them, by name; without their names, only how many, never their keys (ids).
function tablesText(template) {
  if (template.tableNames?.length) return `tables: ${template.tableNames.join(", ")}`;
  const count = template.tables?.length || 0;
  return count === 1 ? "1 table" : `${count} tables`;
}

function clearFilters() {
  router.replace({ query: { ...route.query, audience: undefined, q: undefined } });
}

async function load() {
  loading.value = true;
  problem.value = "";
  try {
    ({ templates: templates.value, sharedTables: sharedTables.value = [], canManage: canManage.value } = await appsApi.templates());
  } catch (error) {
    problem.value = errorText(error, "The ready-made apps couldn't load.");
  } finally {
    loading.value = false;
  }
}
onMounted(load);

// Another copy of a template the home has already: the person chooses, once, whether it shares the first one's things
// or starts fresh with its own.
const copying = ref(null);
const fresh = ref(false);
const copyOpen = computed({ get: () => Boolean(copying.value), set: (open) => { if (!open) copying.value = null; } });
useReturnFocus(copyOpen);
// Its own things in words: "books", "invoices and invoice lines", "books, book parts, courses and more".
const things = computed(() => {
  const words = copying.value?.things || [];
  if (words.length > 3) return `${words.slice(0, 3).join(", ")} and more`;
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0] || "things";
});
function askCopy(template) {
  fresh.value = false;
  copying.value = template;
}
function installCopy() {
  const template = copying.value;
  copying.value = null;
  install(template, false, { again: true, fresh: template.fresh && (fresh.value || !template.share) });
}

// The app just installed, offered to be pinned to everyone's sidebar before it opens (D-293). Pin adds it to the home's
// pins, read afresh, unless the sidebar's 8 are taken; Not now, Escape or a click outside open it unpinned.
const offered = ref(null);
async function answerPin(pin) {
  const offer = offered.value;
  if (!offer) return;
  offered.value = null;
  let notice = offer.notice;
  if (pin) {
    try {
      const { pins } = await appsApi.list();
      const id = String(offer.app.id);
      if (pins.length >= MOST_PINS && !pins.includes(id)) {
        notice = { ...notice, text: `${notice.text} It isn't pinned: ${PINS_FULL}` };
      } else if (!pins.includes(id)) {
        await appsApi.setPins([...pins, id]);
        appsChanged();
      }
    } catch (error) {
      emit("notify", errorText(error, `${offer.app.name} couldn't be pinned.`), "error");
    }
  }
  leaveNotice(offer.app.slug, notice);
  openApp(offer.app, offer.address);
}

async function install(template, sample, copy = {}) {
  installing.value = template.key;
  try {
    const { app, errors, skipped, aiOn, noticesOn, bots = [], published, publishError } = await appsApi.installTemplate(template.key, sample, copy);
    // The app opens once the pin is answered, the one way an app opens (D-202): live when published (D-293), else its
    // draft, and shows this note (left for its first load). What it needs is said, unless the install switched it on
    // (its AI, D-136; its jobs' notices, D-309), and so are the bots it came with (D-148, D-297).
    const switchedOn = aiOn && noticesOn
      ? " AI and its notices are switched on for it."
      : aiOn ? " AI is switched on for it." : noticesOn ? " Its notices are switched on." : "";
    const needs = switchedOn || (template.needs ? ` ${template.needs}` : "");
    const names = bots.map((bot) => bot.name);
    const withBot = names.length ? `, with its bot${names.length > 1 ? "s" : ""}, ${joinNames(names)}` : "";
    const left = skipped
      ? ` ${skipped === 1 ? "1 sample record didn't fit your existing tables and was" : `${skipped} sample records didn't fit your existing tables and were`} left out.`
      : "";
    const notice = errors.length
      ? { text: `${app.name} was added, but its draft needs the Builder: ${errors[0].message}`, color: "error" }
      : published
        ? { text: `${app.name} is installed and ready${withBot}.${needs}${left}` }
        : { text: `${app.name} is ready as a draft${withBot}.${needs}${publishError ? ` ${publishError}` : " Preview it, then publish."}${left}` };
    offered.value = { app, notice, address: published ? `/apps/${app.slug}` : `/apps/${app.slug}?version=draft` };
  } catch (error) {
    emit("notify", errorText(error, "That ready-made app couldn't be installed."), "error");
  } finally {
    installing.value = "";
  }
}
</script>

<template>
  <div v-if="loading" class="apps-templates">
    <v-skeleton-loader v-for="index in 6" :key="index" type="card" height="180" />
  </div>
  <v-alert v-else-if="problem" type="error" variant="tonal" density="compact" data-testid="templates-problem">
    {{ problem }}
    <template #append><v-btn variant="text" size="small" @click="load">Try again</v-btn></template>
  </v-alert>
  <div v-else>
    <div class="text-on-surface-variant mb-4">
      {{ canManage ? "Each installs ready to use: its tables are added, or reused if this home has them already." : "Ask the Builder to install one; the home's owners and admins can install them here." }}
    </div>
    <div class="d-flex flex-wrap align-center ga-3 mb-4">
      <!-- Filter chips: to a screen reader a group named Kind of use of toggle buttons, the one chosen pressed. -->
      <v-chip-group v-model="audience" mandatory role="group" aria-label="Kind of use">
        <v-chip value="all" size="small" role="button" :aria-pressed="audience === 'all'">All ({{ countOf("all") }})</v-chip>
        <v-chip v-for="entry in TEMPLATE_AUDIENCES" :key="entry.key" :value="entry.key" size="small" role="button" :aria-pressed="audience === entry.key">{{ entry.label }} ({{ countOf(entry.key) }})</v-chip>
      </v-chip-group>
      <v-text-field
        :model-value="search"
        prepend-inner-icon="$search"
        placeholder="Search ready-made apps"
        aria-label="Search ready-made apps"
        variant="outlined"
        density="compact"
        hide-details
        clearable
        class="apps-templates__search"
        @update:model-value="search = $event || ''"
      />
    </div>
    <div v-if="!shown.length" class="text-on-surface-variant mb-4">
      No ready-made apps match.
      <v-btn size="small" variant="text" @click="clearFilters">Clear filters</v-btn>
    </div>
    <div class="apps-templates">
      <v-card v-for="template in shown" :key="template.key" flat class="pa-4 d-flex flex-column" :data-template="template.key">
        <div class="d-flex align-center ga-3 mb-2">
          <AppTile :icon="template.icon" :color="template.color" :size="44" />
          <span class="apps-templates__name">{{ template.name }}</span>
          <v-chip v-if="template.public" size="x-small" variant="tonal">Public</v-chip>
        </div>
        <div class="mb-2">{{ template.description }}</div>
        <!-- The library bots it comes with (D-296, D-297): installing adds each, or uses the one the home has. -->
        <div v-if="template.botFaces?.length" class="apps-templates__bot text-on-surface-variant mb-2">
          <span class="apps-templates__faces" aria-hidden="true">
            <MercbotAvatar v-for="bot in template.botFaces" :key="bot.slug" :bot="{ id: bot.slug, ...bot }" :size="20" still />
          </span>
          <span>Comes with {{ joinNames(template.botFaces.map((bot) => bot.name)) }}</span>
        </div>
        <div v-if="template.abilities.length" class="d-flex flex-wrap ga-1 mb-2">
          <v-chip v-for="ability in template.abilities.slice(0, 3)" :key="ability" size="x-small" variant="tonal">{{ ABILITIES[ability] }}</v-chip>
        </div>
        <div v-if="template.needs" class="text-on-surface-variant mb-2">{{ template.needs }}</div>
        <div class="text-on-surface-variant mb-3">{{ template.screens }} screens · {{ tablesText(template) }}</div>
        <v-spacer />
        <div v-if="template.inHome" class="d-flex flex-wrap align-center ga-2">
          <v-chip size="small" variant="tonal" color="primary">In this home</v-chip>
          <v-btn size="small" variant="text" @click="openApp({ slug: template.inHome, name: template.name })">Open</v-btn>
          <v-btn v-if="canManage" size="small" variant="text" :disabled="Boolean(installing)" @click="askCopy(template)">
            {{ installing === template.key ? "Installing…" : "Install another copy" }}
          </v-btn>
        </div>
        <div v-else-if="canManage" class="d-flex flex-wrap ga-2">
          <MercbotPill tone="dark" :disabled="Boolean(installing)" @click="install(template, false)">{{ installing === template.key ? "Installing…" : "Install" }}</MercbotPill>
          <v-btn v-if="template.sample" size="small" variant="text" :disabled="Boolean(installing)" @click="install(template, true)">With sample data</v-btn>
        </div>
        <!-- Someone who can't install asks the Builder, in its chat, with the request begun. -->
        <div v-else class="d-flex flex-wrap ga-2">
          <MercbotPill @click="askToInstall(template)">Ask the Builder to install it</MercbotPill>
        </div>
      </v-card>
    </div>
    <section v-if="sharedTables.length" class="mt-8" data-testid="apps-shared-tables">
      <h2 class="apps-templates__heading mb-1">Shared tables</h2>
      <div class="text-on-surface-variant mb-3">
        Every bot and app keeps its records in these, so there's one list of contacts, to-dos or places for the whole home. A bot adds one the first time it needs it.
      </div>
      <!-- One row per table, its name and whether the home has it above what it's for: it fits a phone's width. -->
      <ul class="apps-shared-tables">
        <li v-for="table in sharedTables" :key="table.key" class="apps-shared-tables__row" :data-shared-table="table.key">
          <div class="d-flex align-center flex-wrap ga-2">
            <router-link v-if="table.inHome" :to="paths.page(`/apps/data/${table.key}`)" class="apps-shared-tables__name">{{ table.label }}</router-link>
            <span v-else class="apps-shared-tables__name">{{ table.label }}</span>
            <v-chip v-if="table.inHome" size="x-small" variant="tonal" color="primary">In this home</v-chip>
            <span v-else class="text-on-surface-variant">Not added yet</span>
          </div>
          <div class="text-on-surface-variant">
            {{ table.description }}
            <span v-if="table.extends"> One row per record of {{ table.extends }}.</span>
            <span v-else-if="table.linksTo.length"> Links to {{ table.linksTo.join(", ") }}.</span>
          </div>
        </li>
      </ul>
    </section>
    <MercbotDialogFrame :open="copyOpen" :title="`Another ${copying?.name || ''}`" :width="460" @close="copyOpen = false">
      <template v-if="copying">
        <p v-if="!copying.fresh" class="mb-3">
          You have {{ copying.name }} already. The new one will show the same things, since what {{ copying.name }} keeps is
          shared with your other apps.
        </p>
        <p v-else-if="!copying.share" class="mb-3">
          You have {{ copying.name }} already. The new one starts fresh, with its own {{ things }}: {{ copying.name }} does
          work on its own, and two apps sharing the same things would each do it.
        </p>
        <p v-else class="mb-3">You have {{ copying.name }} already. How should the new one start?</p>
        <v-radio-group v-if="copying.fresh && copying.share" v-model="fresh" hide-details>
          <v-radio :value="false" class="mb-2">
            <template #label>
              <div>
                <div class="mb-text-strong text-on-surface">Share with {{ copying.name }}</div>
                <div class="text-on-surface-variant">Both show the same {{ things }}.</div>
              </div>
            </template>
          </v-radio>
          <v-radio :value="true">
            <template #label>
              <div>
                <div class="mb-text-strong text-on-surface">Start fresh</div>
                <div class="text-on-surface-variant">It keeps its own {{ things }}, separate from {{ copying.name }}.</div>
              </div>
            </template>
          </v-radio>
        </v-radio-group>
        <p v-if="copying.fresh && copying.share" class="text-on-surface-variant mt-4 mb-0">You choose once: this can't be changed later.</p>
      </template>
      <template #actions>
        <MercbotPill @click="copying = null">Cancel</MercbotPill>
        <MercbotPill tone="dark" @click="installCopy">Add the copy</MercbotPill>
      </template>
    </MercbotDialogFrame>
    <MercbotDialogFrame :open="Boolean(offered)" :title="`Pin ${offered?.app.name || ''} to the sidebar?`" @close="answerPin(false)">
      <p class="apps-templates__offer">Pinned apps stay at the top of everyone's Apps in this home, so it's always one tap away.</p>
      <template #actions>
        <MercbotPill @click="answerPin(false)">Not now</MercbotPill>
        <MercbotPill tone="dark" @click="answerPin(true)">Pin</MercbotPill>
      </template>
    </MercbotDialogFrame>
  </div>
</template>

<style scoped>
.apps-templates {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 16px;
}
.apps-shared-tables {
  list-style: none;
  padding: 0;
  margin: 0;
}
.apps-shared-tables__row {
  padding: 12px 0;
  border-bottom: 1px solid rgb(var(--v-theme-outline-variant));
}
/* A table's name reads as the row's title, in on-surface; one the home has opens it, underlined on hover only. */
.apps-shared-tables__name {
  font-size: 14px;
  font-weight: 600;
  color: rgb(var(--v-theme-on-surface));
  text-decoration: none;
}
a.apps-shared-tables__name:hover,
a.apps-shared-tables__name:focus-visible {
  text-decoration: underline;
  text-decoration-color: rgb(var(--v-theme-outline-variant));
}
/* The page's section title, 18px at 600 (section 2). */
.apps-templates__heading {
  font-size: 18px;
  line-height: 24px;
  font-weight: 600;
}
.apps-templates__offer {
  margin: 0;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
}
.apps-templates__search {
  flex: 1 1 220px;
  max-width: 320px;
}
/* A template's name, as a list's names are: 15px at 600 (docs/ui-style.md, section 2). */
.apps-templates__bot {
  display: flex;
  align-items: center;
  gap: 6px;
}
/* The bots' own faces, side by side. */
.apps-templates__faces {
  display: inline-flex;
  flex: none;
  gap: 2px;
}
.apps-templates__name {
  min-width: 0;
  font-size: 15px;
  line-height: 20px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
