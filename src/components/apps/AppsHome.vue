<script setup>
import { computed, defineAsyncComponent, inject, onMounted, reactive, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import ShellUpButton from "@jskit-ai/shell-web/client/components/ShellUpButton";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import MercbotConfirmDialog from "@/components/mercbot/MercbotConfirmDialog.vue";
import MercbotDialogFrame from "@/components/mercbot/MercbotDialogFrame.vue";
import MercbotMenu from "@/components/mercbot/MercbotMenu.vue";
import MercbotPill from "@/components/mercbot/MercbotPill.vue";
import { shellPreferences } from "@/components/mercbot/shellPreferences.js";
import { updateAllApps, updatedText } from "@/components/mercbot/appBubbles.js";
import { NO_STAGE, STAGE_KEY, tableOnStage } from "@/components/mercbot/stage.js";
import AppIconPicker from "./AppIconPicker.vue";
import AppRenameDialog from "./AppRenameDialog.vue";
import { appsApi, errorText } from "./appsApi.js";
import { APP_EXAMPLES, showsCreateEntry, showsCreateTile, startApp } from "./appsIntro.js";
import { broughtBackText, canBringBack, removedTiles, removeQuestion } from "./appRemoval.js";
import AppTile from "./AppTile.vue";
import AppUpdateDialog from "./AppUpdateDialog.vue";
import { APP_COLOURS } from "@/theme/palettes.js";
import { useAppExit } from "./useAppExit.js";
import { opensInPlace, useOpenApp } from "./useOpenApps.js";
import { appsChanged } from "./usePinnedApps.js";
import { notPinnedText } from "./pinLimit.js";
import { useSnackbar } from "./useSnackbar.js";
import { useReturnFocus } from "../mercbot/useReturnFocus.js";

// Get BotApps, Activity, Scripts and Look load as they first open, not with My BotApps (Speed pass).
const AppsActivity = defineAsyncComponent(() => import("./AppsActivity.vue"));
const AppsLook = defineAsyncComponent(() => import("./AppsLook.vue"));
const AppsScripts = defineAsyncComponent(() => import("./AppsScripts.vue"));
const AppsTemplates = defineAsyncComponent(() => import("./AppsTemplates.vue"));

// The Apps area of a home (D-35): its apps, its tables and everything that changed. Owners and admins remove an app
// from its tile's menu, after a confirmation (D-149); the Removed chip lists removed apps and retired views (D-62), each
// brought back as it was.
// Apps are made by talking to the Builder (D-158): the first tile, "Create an app" (appsIntro.js), explains it, and its
// Talk to button opens the person's chat with the Builder for making apps, which every home has (D-169: its main bot, made
// with the home's first need of it): their Making apps chat with it when it's the main bot (19 Dec 2026), else their own.
// The shell's button first in its bar is the apps area's close, as an app's is: back to where the area was entered
// from in one step (D-123).
const route = useRoute();
const router = useRouter();
const paths = usePaths();
/**
 * On amazing mode's stage (MercbotStage.vue, plan item 22), over the chat: its tab is its own, never in the chat's
 * address; a table opens on the stage in its place; the stage's × and Back are the way out, so it claims none.
 * @type {import("@/components/mercbot/stage.js").StageHost}
 */
const stage = inject(STAGE_KEY, NO_STAGE);
useAppExit(undefined, { closes: () => !stage.on });
// An app opens one way (D-202): on its own screen, its icon in the bar at the foot of the home's page. One never
// published opens its draft, where it's previewed and published.
const openApp = useOpenApp();
const firstScreen = (app) => (!app.liveVersionId && app.draftVersionId ? `/apps/${app.slug}?version=draft` : "");
// A tile is a link to the app's address: a plain click opens it here, but not one its menu took, and a click asking for
// another tab or window is the browser's.
function openTile(event, app) {
  if (!opensInPlace(event)) return;
  event.preventDefault();
  openApp(app, firstScreen(app));
}
const stageTab = ref("apps");
const tab = computed({
  get: () => {
    const asked = stage.on ? stageTab.value : route.query.tab;
    return ["apps", "data", "activity", "templates", "scripts", "look"].includes(asked) ? asked : "apps";
  },
  set: (value) => {
    if (stage.on) stageTab.value = value;
    else router.replace({ query: { ...route.query, tab: value === "apps" ? undefined : value } });
  }
});
/** A table of My data opened: its page, or on the stage in BotApp Center's place. */
const openTable = (table) => (stage.on ? stage.open(tableOnStage(table)) : router.push(paths.page(`/apps/data/${table.key}`)));

// A list that couldn't be read says so (`problem`, `tablesProblem`), with Try again, never an empty home.
const state = reactive({ loading: true, problem: "", apps: [], pins: [], builder: null, tables: [], tablesLoading: true, tablesProblem: "", retired: [], retiredProblem: "" });
// A confirmation goes after 3 seconds; what went wrong, often naming apps to go and open, stays 10 (useSnackbar).
const { snackbar, notify, timeout: snackbarTimeout } = useSnackbar();
const pinned = computed(() => new Set(state.pins));
const liveTables = computed(() => state.tables.filter((table) => !table.obsolete));
// Views (D-55) sit with the apps, and can be picked out once there are any.
const showing = ref("all");
const hasViews = computed(() => state.apps.some((app) => app.kind === "view") || state.retired.length > 0);
const tiles = computed(() => state.apps.filter((app) => showing.value === "all" || (app.kind === "view") === (showing.value === "views")));
const builderName = computed(() => state.builder?.name || "Mercbot");
const createTile = computed(() => showsCreateTile({ seen: shellPreferences.appsIntroSeen, apps: state.apps.length, showing: showing.value }));
// Once the tile has gone, a compact Create an app stays, which goes straight to the Builder's chat (D-235).
const createEntry = computed(() => !state.loading && !state.problem && showsCreateEntry({ seen: shellPreferences.appsIntroSeen, apps: state.apps.length, showing: showing.value }));
const explaining = ref(false);
useReturnFocus(explaining);
// Reading the explanation, whichever way it's closed, is what puts the tile away.
watch(explaining, (open) => {
  if (!open) shellPreferences.appsIntroSeen = true;
});
function talkToBuilder() {
  explaining.value = false;
  newApp();
}

const changed = (at) => {
  const minutes = Math.round((Date.now() - new Date(at).getTime()) / 60000);
  if (minutes < 1) return "changed just now";
  if (minutes < 60) return `changed ${minutes} min ago`;
  if (minutes < 1440) return `changed ${Math.round(minutes / 60)} h ago`;
  return `changed ${new Date(at).toLocaleDateString()}`;
};

// My data's tables come with every table's record count, which the server counts table by table: they're read when
// that tab is shown, once, and again there after the apps change (an app's name or removal changes their "Used by").
let tablesRead = false;
function loadTables() {
  tablesRead = true;
  Object.assign(state, { tablesLoading: true, tablesProblem: "" });
  appsApi.tables().then(
    ({ tables }) => Object.assign(state, { tables, tablesLoading: false }),
    (error) => Object.assign(state, { tablesLoading: false, tablesProblem: errorText(error, "The tables couldn't load.") })
  );
}
watch(tab, (shown) => {
  if (shown === "data" && !tablesRead) loadTables();
});

// The Removed list (removed apps and retired views): one that couldn't be read says so in the server's words, with Try
// again, rather than the home seeming to have nothing to bring back.
async function loadRetired() {
  state.retiredProblem = "";
  try {
    state.retired = removedTiles(await appsApi.retiredViews());
  } catch (error) {
    state.retiredProblem = errorText(error, "Removed apps and views couldn't load.");
  }
}

async function load() {
  Object.assign(state, { loading: true, problem: "" });
  tablesRead = false;
  if (tab.value === "data") loadTables();
  // The Removed list is asked for with the apps, not after them.
  loadRetired();
  try {
    Object.assign(state, await appsApi.list());
  } catch (error) {
    state.problem = errorText(error, "The apps couldn't load.");
  } finally {
    state.loading = false;
  }
}

// Removed apps (D-149) and retired views (D-62) come back as they were; one whose name is now taken comes back renamed,
// and says so.
async function bringBack(tile) {
  try {
    const back = await appsApi.bringBack(tile.key);
    notify(broughtBackText(back, tile.title));
    appsChanged();
    if (state.retired.length === 1) showing.value = "all";
    await load();
  } catch (error) {
    notify(errorText(error, "It couldn't be brought back."), "error");
  }
}
onMounted(load);
// An app removed from its own details comes here, saying so once (D-149).
onMounted(() => {
  if (!route.query.removed) return;
  notify(`${route.query.removed} is removed. Bring it back any time from Removed.`);
  router.replace({ query: { ...route.query, removed: undefined } });
});

// Removing an app (D-149): owners and admins, from its tile's menu, once they've confirmed.
const removing = ref(null);
const question = computed(() => (removing.value ? removeQuestion(removing.value) : { title: "", text: "", confirmLabel: "" }));
async function removeApp() {
  const app = removing.value;
  try {
    await appsApi.removeApp(app.slug);
    notify(`${app.name} is removed. Bring it back any time from Removed.`);
    appsChanged();
    await load();
  } catch (error) {
    notify(errorText(error, "It couldn't be removed."), "error");
  }
}

// Has updates (D-162): the app whose template improved, its update offered in a dialog (AppUpdateDialog).
const updating = ref(null);
async function updated(message) {
  updating.value = null;
  notify(message);
  appsChanged();
  await load();
}

// Update all (D-221): every app with an update takes it, for owners and admins; a forked app keeps its own Has updates.
// The server works in rounds (updateAllApps, as the bubbles' apps card asks it). One that couldn't be updated is named,
// and stays as it was with its update still there.
const canUpdateAll = computed(() => state.canManage && state.apps.some((app) => app.templateUpdate && !app.forked));
const updatingAll = ref(false);
async function updateAll() {
  updatingAll.value = true;
  // How many apps the server answered for: the home's apps changed only if it answered for some.
  let answered = 0;
  const round = async (tried) => {
    const said = await appsApi.updateAll(tried);
    answered += said.results.length;
    return said;
  };
  try {
    const answer = await updateAllApps(round);
    notify(updatedText(answer, "Has updates"), answer.stuck.length ? "error" : undefined);
  } catch (error) {
    // A later round that failed: the server's words, then what the earlier rounds did, which stays done.
    const said = errorText(error, "The apps couldn't be updated. Try again.");
    const before = error.done === 1 ? "1 app was" : `${error.done} apps were`;
    notify(error.done ? `${said} ${before} updated before it stopped: press Update all again for the rest.` : said, "error");
  } finally {
    updatingAll.value = false;
  }
  if (answered) appsChanged();
  // The list again, also when nothing was left to update (another person's Update all): its Has updates and this button
  // show what is true now.
  await load();
}

// Check for updates (D-248): anyone in the home asks the BotApps repository again now, where the copy names one and the
// home has an app made from a template. The list is read again without its skeletons, so each app's Has updates shows
// at once, and the snackbar says what came of it.
const canCheckUpdates = computed(() => Boolean(state.checksUpdates) && state.apps.some((app) => app.templateKey));
const checkingUpdates = ref(false);
const checkLabel = computed(() => (checkingUpdates.value ? "Checking…" : "Check for updates"));
// The apps the repository didn't answer for (`unreached`) are named, never taken as up to date.
const missedText = (unreached) => (unreached.length
  ? `${unreached.length === 1 ? unreached[0].name : `${unreached.length} apps`} couldn't be checked: the BotApps repository didn't answer. Try again in a few minutes.`
  : "");
function checkedText({ checked, finished, updates = [], unreached = [] }) {
  if (!checked) return "There's nothing to check: these BotApps come with Mercbot and update with it.";
  const names = updates.map((app) => app.name).join(", ");
  const still = "Some apps are still being checked";
  const missed = missedText(unreached);
  if (!updates.length) return finished ? missed || "Everything is up to date." : `No updates yet. ${still}: check again in a minute.`;
  const found = updates.length === 1 ? `1 app has an update: ${names}.` : `${updates.length} apps have updates: ${names}.`;
  return finished ? [found, missed].filter(Boolean).join(" ") : `${found} ${still}.`;
}
async function checkUpdates() {
  if (checkingUpdates.value) return;
  checkingUpdates.value = true;
  try {
    const answer = await appsApi.checkUpdates();
    if (answer.checked) await appsApi.list().then((listed) => Object.assign(state, listed), () => {});
    // One the repository didn't answer for stays on screen as long as a failure does (useSnackbar).
    notify(checkedText(answer), answer.unreached?.length ? "error" : undefined);
  } catch (error) {
    notify(errorText(error, "The check couldn't run. Try again."), "error");
  } finally {
    checkingUpdates.value = false;
  }
}

// An app's name, changed from its tile's menu by owners and admins; its address stays.
const renaming = ref(null);
async function renamed(name) {
  renaming.value = null;
  notify(`Renamed ${name}.`);
  await load();
}

// A tile's picture and colour (D-141), changed from its menu.
const picking = ref(null);
const savingIcon = ref(false);
async function saveIcon(look) {
  savingIcon.value = true;
  try {
    await appsApi.setAppIcon(picking.value.slug, look);
    picking.value = null;
    appsChanged();
    await load();
  } catch (error) {
    notify(errorText(error, "The picture couldn't be saved."), "error");
  } finally {
    savingIcon.value = false;
  }
}

async function togglePin(app) {
  const next = pinned.value.has(app.id) ? state.pins.filter((id) => id !== app.id) : [...state.pins, app.id];
  try {
    state.pins = (await appsApi.setPins(next)).pins;
    appsChanged();
    // The server keeps the first MOST_PINS of the pins it's sent: a Pin it dropped says so.
    if (next.includes(app.id) && !state.pins.includes(app.id)) notify(notPinnedText(app.name), "error");
  } catch (error) {
    notify(errorText(error, "Pinning didn't work."), "error");
  }
}

// The person's chat with the Builder for making apps (startApp, appsIntro.js), as the search palette's Create an app opens it.
async function newApp() {
  try {
    if (!state.builder) state.builder = (await appsApi.builder()).builder;
    await startApp(router, { chat: paths.page("/"), builder: state.builder });
  } catch (error) {
    notify(errorText(error, "The Builder's chat couldn't open."), "error");
  }
}
</script>

<template>
  <div class="apps-home">
    <header class="apps-home__bar">
      <ShellUpButton v-if="!stage.on" />
      <v-tabs v-model="tab" color="primary" density="compact">
        <!-- The person's own first, then where more come from, then their data (D-202). -->
        <v-tab value="apps">My BotApps</v-tab>
        <v-tab value="templates">Get BotApps</v-tab>
        <v-tab value="data">My data</v-tab>
        <v-tab value="activity">Activity</v-tab>
        <v-tab value="scripts">Scripts</v-tab>
        <v-tab value="look">Look</v-tab>
      </v-tabs>
    </header>

    <!-- The page's visible title (normal-mode cleanup), above every tab, so the tabs in the bar stay where they were. -->
    <main class="apps-home__main" aria-labelledby="apps-home-title">
      <h1 id="apps-home-title" class="apps-home__title">BotApp Center</h1>
      <template v-if="tab === 'apps'">
        <v-alert v-if="state.problem" type="error" variant="tonal" density="compact" class="mb-4">
          {{ state.problem }}
          <template #append><v-btn variant="text" size="small" @click="load">Try again</v-btn></template>
        </v-alert>
        <v-alert v-if="state.retiredProblem" type="error" variant="tonal" density="compact" class="mb-4" data-testid="apps-retired-problem">
          {{ state.retiredProblem }}
          <template #append><v-btn variant="text" size="small" @click="loadRetired">Try again</v-btn></template>
        </v-alert>
        <div v-if="state.loading" class="apps-home__grid">
          <v-skeleton-loader v-for="index in 4" :key="index" type="card" height="140" />
        </div>
        <div v-if="createEntry || ((canUpdateAll || canCheckUpdates) && showing !== 'retired')" class="d-flex justify-end flex-wrap ga-2 mb-2">
          <MercbotPill v-if="canCheckUpdates && showing !== 'retired'" v-pending="checkingUpdates" data-testid="apps-check-updates" @click="checkUpdates"><v-icon icon="$refresh" size="16" aria-hidden="true" />{{ checkLabel }}</MercbotPill>
          <MercbotPill v-if="canUpdateAll && showing !== 'retired'" v-pending="updatingAll" data-testid="apps-update-all" @click="!updatingAll && updateAll()"><v-icon icon="$sync" size="16" aria-hidden="true" />{{ updatingAll ? "Updating…" : "Update all" }}</MercbotPill>
          <!-- A returning person's way to start an app (D-235): straight to the Builder's chat. -->
          <MercbotPill v-if="createEntry" data-testid="create-app-entry" @click="newApp"><v-icon icon="$add" size="16" aria-hidden="true" />Create an app</MercbotPill>
        </div>
        <!-- Filter chips: to a screen reader a group named Show of toggle buttons, the one chosen pressed. -->
        <v-chip-group v-if="(state.apps.length && hasViews) || state.retired.length" v-model="showing" mandatory class="mb-2" role="group" aria-label="Show">
          <v-chip value="all" size="small" role="button" :aria-pressed="showing === 'all'">All</v-chip>
          <v-chip value="apps" size="small" role="button" :aria-pressed="showing === 'apps'">Apps</v-chip>
          <v-chip value="views" size="small" role="button" :aria-pressed="showing === 'views'">Views</v-chip>
          <v-chip v-if="state.retired.length" value="retired" size="small" role="button" :aria-pressed="showing === 'retired'">Removed</v-chip>
        </v-chip-group>
        <div v-if="showing === 'retired'" class="apps-home__grid">
          <v-card v-for="tile in state.retired" :key="tile.key" flat class="pa-4 apps-home__tile" :data-removed="tile.key">
            <AppTile :icon="tile.icon" :color="tile.color" :picture="tile.picture" :size="44" />
            <div class="apps-home__name mt-3">{{ tile.title }}</div>
            <div class="d-flex align-center flex-wrap ga-2 mt-1">
              <v-chip size="x-small" variant="tonal">{{ tile.label }}</v-chip>
              <v-spacer />
              <MercbotPill v-if="canBringBack(tile, state.canManage)" @click="bringBack(tile)">Bring back</MercbotPill>
            </div>
          </v-card>
        </div>
        <div v-else-if="!state.loading && !state.problem" class="apps-home__grid">
          <v-card v-if="createTile" flat class="pa-4 apps-home__tile apps-home__create" role="button" tabindex="0" data-testid="create-app" @click="explaining = true" @keydown.enter.self.prevent="explaining = true" @keydown.space.self.prevent="explaining = true">
            <span class="apps-home__plus"><v-icon icon="$add" size="28" /></span>
            <div class="apps-home__name mt-3">Create an app</div>
            <div class="mb-text-13 text-on-surface-variant mt-1">Describe it to {{ builderName }} and it builds it for you</div>
          </v-card>
          <!-- An app never published opens its draft, where it's previewed and published. -->
          <v-card
            v-for="app in tiles"
            :key="app.id"
            flat
            class="pa-4 apps-home__tile"
            :href="paths.page(`/apps/${app.slug}`)"
            :data-testid="`app-tile-${app.slug}`"
            @click="openTile($event, app)"
          >
            <div class="d-flex align-start ga-3">
              <AppTile :icon="app.icon" :color="app.color" :picture="app.picture" :size="44" />
              <v-spacer />
              <MercbotMenu>
                <template #activator="{ props: menuProps }">
                  <v-btn v-bind="menuProps" icon="$moreVert" variant="text" size="small" :aria-label="`${app.kind === 'view' ? 'View menu' : 'App menu'}: ${app.name}`" @click.prevent />
                </template>
                <template #default="{ menu }">
                  <v-list v-bind="menu" density="compact">
                    <v-list-item v-if="state.canManage" role="menuitem" :prepend-icon="pinned.has(app.id) ? '$keepOffFilled' : '$keepFilled'" :title="pinned.has(app.id) ? 'Unpin from sidebar' : 'Pin to sidebar'" @click="togglePin(app)" />
                    <v-list-item v-if="app.draftVersionId" role="menuitem" title="Preview the draft" @click="openApp(app, `/apps/${app.slug}?version=draft`)" />
                    <v-list-item v-if="state.canManage && app.kind !== 'view'" role="menuitem" prepend-icon="$edit" title="Rename" @click="renaming = app" />
                    <v-list-item role="menuitem" prepend-icon="$photoCameraFilled" title="Change picture" @click="picking = app" />
                    <v-list-item v-if="state.canManage && app.kind !== 'view'" role="menuitem" prepend-icon="$archive" title="Remove app" @click="removing = app" />
                  </v-list>
                </template>
              </MercbotMenu>
            </div>
            <div class="apps-home__name mt-3">{{ app.name }}</div>
            <div class="d-flex align-center flex-wrap ga-2 mt-1">
              <v-chip size="x-small" variant="tonal">{{ app.kind === "view" ? "View" : app.visibility === "public" ? "Public" : "Internal" }}</v-chip>
              <v-chip v-if="app.draftVersionId" size="x-small" variant="tonal" color="primary">Draft</v-chip>
              <v-chip v-if="app.forked" size="x-small" variant="tonal">Forked</v-chip>
              <v-chip v-if="!app.liveVersionId && app.kind !== 'view'" size="x-small" variant="tonal" color="warning">Not published</v-chip>
              <span class="mb-text-12 text-on-surface-variant">{{ changed(app.updatedAt) }}</span>
            </div>
            <MercbotPill
              v-if="app.templateUpdate && state.canManage"
              class="mt-3 apps-home__update"
              data-testid="app-has-updates"
              @click.prevent="updating = app"
            >
              <v-icon icon="$sync" size="16" aria-hidden="true" />Has updates!
            </MercbotPill>
            <v-chip v-else-if="app.templateUpdate" size="x-small" variant="tonal" color="primary" class="mt-2">Has updates: an owner or admin can update it</v-chip>
          </v-card>
        </div>
      </template>

      <template v-else-if="tab === 'data'">
        <v-card flat>
          <v-table>
            <thead>
              <tr><th>Table</th><th>Records</th><th>Fields</th><th>Used by</th></tr>
            </thead>
            <tbody v-if="state.tablesLoading">
              <tr v-for="index in 3" :key="index"><td v-for="column in 4" :key="column"><v-skeleton-loader type="text" /></td></tr>
            </tbody>
            <tbody v-else>
              <tr v-for="table in liveTables" :key="table.id" class="apps-home__row" @click="openTable(table)">
                <!-- The table's name is its link, so the keyboard reaches each table; the row's click is the pointer's. -->
                <td class="mb-text-strong">
                  <button v-if="stage.on" type="button" class="apps-home__table-link" @click.stop="openTable(table)">{{ table.label }}</button>
                  <router-link v-else :to="paths.page(`/apps/data/${table.key}`)" class="apps-home__table-link" @click.stop>{{ table.label }}</router-link>
                </td>
                <td>{{ table.count ?? "—" }}</td>
                <td>{{ table.fields.filter((field) => !field.obsolete).length }}</td>
                <td>{{ table.usedBy.map((app) => app.name).join(", ") || "—" }}</td>
              </tr>
              <tr v-if="state.tablesProblem">
                <td colspan="4" class="text-error">{{ state.tablesProblem }} <v-btn variant="text" size="small" @click="loadTables">Try again</v-btn></td>
              </tr>
              <tr v-else-if="!liveTables.length"><td colspan="4" class="text-on-surface-variant">No tables yet. The Builder makes them when it makes an app.</td></tr>
            </tbody>
          </v-table>
        </v-card>
      </template>

      <AppsTemplates v-else-if="tab === 'templates'" @notify="notify" />
      <AppsScripts v-else-if="tab === 'scripts'" @notify="notify" />
      <AppsLook v-else-if="tab === 'look'" @notify="notify" />
      <AppsActivity v-else />
    </main>

    <MercbotDialogFrame :open="explaining" :title="`Create an app by talking to ${builderName}`" :width="480" :frame="{ 'data-testid': 'create-app-dialog' }" @close="explaining = false">
      <div class="mb-text-14 mb-3">
        There's nothing to set up here. Tell {{ builderName }} in a chat what you'd like, in your own words, and it builds
        the app for you. Ask it for changes the same way, any time.
      </div>
      <div class="mb-text-14 text-on-surface-variant mb-2">For example:</div>
      <ul class="apps-home__examples mb-text-14">
        <li v-for="example in APP_EXAMPLES" :key="example">“{{ example }}”</li>
      </ul>
      <template #actions>
        <MercbotPill @click="explaining = false">Close</MercbotPill>
        <MercbotPill tone="dark" @click="talkToBuilder">Talk to {{ builderName }}</MercbotPill>
      </template>
    </MercbotDialogFrame>

    <AppRenameDialog :app="renaming" @close="renaming = null" @renamed="renamed" />

    <AppIconPicker
      :open="Boolean(picking)"
      :name="picking?.name || ''"
      :slug="picking?.slug || ''"
      :icon="picking?.icon || 'apps'"
      :color="picking?.color || APP_COLOURS[0].value"
      :picture="picking?.picture || null"
      :saving="savingIcon"
      @update:open="(open) => { if (!open) picking = null; }"
      @save="saveIcon"
      @failed="(message) => notify(message, 'error')"
    />

    <AppUpdateDialog :app="updating" @close="updating = null" @updated="updated" @failed="(message) => { updating = null; notify(message, 'error'); }" />

    <MercbotConfirmDialog
      :model-value="Boolean(removing)"
      :title="question.title"
      :text="question.text"
      :confirm-label="question.confirmLabel"
      @update:model-value="(open) => { if (!open) removing = null; }"
      @confirm="removeApp"
    />

    <v-snackbar v-model="snackbar.open" :color="snackbar.color" :timeout="snackbarTimeout">{{ snackbar.text }}</v-snackbar>
  </div>
</template>

<style scoped>
/* A tile's Has updates! is one line, as every pill's label (docs/ui-style.md), in a phone's narrow two-column tile too. */
.apps-home__update {
  white-space: nowrap;
}
/* BotApp Center's own words are ordinary UI text, 13px (docs/ui-style.md, section 2), where the page's would be 16. */
.apps-home {
  min-height: 100vh;
  font-size: 13px;
  line-height: 18px;
}
.apps-home__bar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 16px;
  border-bottom: 1px solid rgb(var(--v-theme-outline-variant));
}
.apps-home__main {
  padding: 24px;
  max-width: 1200px;
}
/* The page's title, 22px at 600 (docs/ui-style.md, section 2), on one line. */
.apps-home__title {
  margin: 0 0 16px;
  overflow: hidden;
  font-size: 22px;
  line-height: 28px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.apps-home__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 16px;
}
/* On a phone two tiles a row, 12px apart, as a phone's home screen shows apps, rather than one tall column of them: a
   tile's name ends in "…" and its chips wrap within it (docs/ui-style.md, sections 2 and 12). */
@media (max-width: 599px) {
  .apps-home__grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }
}
.apps-home__row {
  cursor: pointer;
}
.apps-home__create {
  cursor: pointer;
}
.apps-home__create:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}
/* A table's name reads as the row's title, never a browser-blue link; underlined on hover and focus. */
.apps-home__table-link {
  color: rgb(var(--v-theme-on-surface));
  text-decoration: none;
}
/* On the stage a table's name is a button that opens it there, drawn as the link it is elsewhere. */
button.apps-home__table-link {
  padding: 0;
  font: inherit;
  cursor: pointer;
}
.apps-home__table-link:hover,
.apps-home__table-link:focus-visible {
  text-decoration: underline;
}
.apps-home__table-link:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}
.apps-home__plus {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 8px;
  background: rgb(var(--v-theme-primary-container));
  color: rgb(var(--v-theme-on-primary-container));
}
/* A tile's name, as a list's names are: 15px at 600, on one line. */
.apps-home__name {
  overflow: hidden;
  font-size: 15px;
  line-height: 20px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.apps-home__examples {
  margin: 0;
  padding-left: 20px;
}
</style>
