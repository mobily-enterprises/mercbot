<script setup>
import { computed, nextTick, ref, watch } from "vue";
import { serverUrl } from "@jskit-ai/http-web/client";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { useRouter } from "vue-router";
import MercbotAddAccount from "./MercbotAddAccount.vue";
import MercbotAppPeople from "./MercbotAppPeople.vue";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotCredentialsForm from "./MercbotCredentialsForm.vue";
import MercbotMenu from "./MercbotMenu.vue";
import MercbotPill from "./MercbotPill.vue";
import MercbotPluginLogo from "./MercbotPluginLogo.vue";
import MercbotRequestPace from "./MercbotRequestPace.vue";
import MercbotSwitch from "./MercbotSwitch.vue";
import { saidByServer } from "./accountApi.js";
import { openSignIn, pluginsApi } from "./pluginsApi.js";
import { useHomes } from "./homesApi.js";
import { useAppAccounts } from "./useAppAccounts.js";
import { usePrivateSkill } from "./usePrivateSkill.js";
import { useSignInWatch } from "./useSignInWatch.js";
import { signInInThisTab } from "./signInReturn.js";
import {
  BADGES,
  BADGE_WORDS,
  rowBadge,
  MAIN_CATEGORIES,
  MORE_CATEGORIES,
  OVERVIEW_LIMIT,
  SEARCH_SHOWN,
  accountLine,
  accountTitle,
  actionLabel,
  availability,
  catalogueSections,
  credentialsSavedWords,
  enabledCount,
  linksOnly,
  parts,
  removeAppQuestion,
  searchApps,
  searchCategories,
  signsIn,
  working,
  worstState
} from "./appsCatalogue.js";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { useReturnFocus } from "./useReturnFocus.js";
import { usePhone } from "./usePhone.js";

// Connect apps and skills: catalogue, app detail, Manage and private skill pages in one modal.
// On a phone it fills the screen (D-36 UX bar).
const paths = usePaths();
const router = useRouter();
const phone = usePhone();
const props = defineProps({
  mainBot: { type: Object, default: null },
  // Opens straight on one private skill, as from a skill link in the chat,
  // or on one app's page, as from the search palette.
  skillId: { type: String, default: "" },
  appId: { type: String, default: "" },
  // "manage" opens on Your apps and skills, at Private skills, as Skills does (Ctrl+Alt+W, the sidebar).
  startPage: { type: String, default: "" }
});
const open = defineModel({ type: Boolean, default: false });
useReturnFocus(open);
const emit = defineEmits(["failure"]);

const plugins = ref([]);
const skills = ref([]);
const loaded = ref(false);
// What the person reads when the list didn't load (the server's refusal, else Mercbot's words), or "".
const loadProblem = ref("");
const page = ref("catalogue");
const category = ref("All");
const query = ref("");
const currentId = ref("");
const busyId = ref("");
const busyLabel = ref("");
const toast = ref("");
// An app connected with API credentials (D-93) has no sign-in: its page shows the form for them in the account's row.
const enteringCredentials = ref("");
// Every account is the home's (D-111); the home's owners and admins enter an app's API credentials that are the whole
// home's (D-93).
const { current: currentHome } = useHomes();
const homeName = computed(() => currentHome.value?.name || "this home");
const managesHome = ref(false);
const skillsHeading = ref(null);
let toastTimer = null;
const onFailure = (error) => emit("failure", error);
const { skill, skillDraft, confirmingDelete, openSkill, skillChanged, saveSkill, deleteSkill } =
  usePrivateSkill({ skills, page, showToast, onFailure });
const {
  addingAccount, adding, removingAccount, removing, removeAccount, addAccount,
  renamingAccountId, accountName, startAccountRename, commitAccountRename,
  switching, chooseOnlyConnectorWrites
} = useAppAccounts({ plugins, signIn, onFailure });
/** How each account's line reads and what the person may do with it (D-110, D-111). */
const lineOf = (account) => accountLine(account, current.value, { homeName: homeName.value });
// Remove from this home asks first, saying what goes with it.
const confirmingUninstall = ref(false);
const uninstallQuestion = computed(() => (current.value ? removeAppQuestion(current.value, homeName.value) : ""));

async function load() {
  // The screen stays usable with the list it last had while this read is on its way, so an answer that came
  // meanwhile (Connect's, a sign-in's, a switch's) or a skill saved or deleted meanwhile is newer than this read and
  // stays.
  const shown = { plugins: plugins.value, skills: skills.value };
  try {
    const result = await pluginsApi.list();
    if (plugins.value === shown.plugins) plugins.value = result.plugins;
    if (skills.value === shown.skills) skills.value = result.skills;
    pasteSignIn.value = Boolean(result.pasteSignIn);
    managesHome.value = Boolean(result.managesHome);
    loadProblem.value = "";
  } catch (error) {
    // Said in place, with Try again, rather than as a list with nothing in it.
    loadProblem.value = saidByServer(error, "Your apps and skills didn't load.");
  }
  loaded.value = true;
}

function retryLoad() {
  loaded.value = false;
  load();
}

watch(open, async (value) => {
  if (!value) return;
  page.value = props.startPage || "catalogue";
  category.value = "All";
  query.value = "";
  await load();
  const linked = props.skillId && skills.value.find((entry) => entry.id === props.skillId);
  const app = props.appId && plugins.value.find((plugin) => plugin.id === props.appId);
  if (app) openPlugin(app);
  else if (linked) openSkill(linked);
  else if (props.skillId && !loadProblem.value) showToast("That skill has been deleted.");
  else if (page.value === "manage") {
    await nextTick();
    skillsHeading.value?.scrollIntoView({ block: "start" });
  }
}, { immediate: true });

// Coming-soon apps can't be signed in to, so they never count among the added ones.
const installed = computed(() => plugins.value.filter((plugin) => plugin.installed && !plugin.soon));
const current = computed(() => plugins.value.find((plugin) => plugin.id === currentId.value) || null);
const sections = computed(() => catalogueSections(plugins.value, category.value));
// Search: its first eight apps, how many matched when there are more, then the categories that match.
const found = computed(() => searchApps(plugins.value, query.value));
const results = computed(() => found.value.slice(0, SEARCH_SHOWN));
const categoryResults = computed(() => searchCategories(query.value));

function showToast(text) {
  toast.value = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.value = ""; }, 5000);
}

function openPlugin(plugin) {
  currentId.value = plugin.id;
  enteringCredentials.value = "";
  addingAccount.value = false;
  confirmingUninstall.value = false;
  removingAccount.value = "";
  toolsOpen.value = false;
  query.value = "";
  page.value = "detail";
}

// Add to this home (D-110, D-111) adds the app, showing "adding", and never signs in: one people sign in to opens its page at the
// Add account step, whose one button signs the new account in; one connected with the home's API credentials opens
// their form. It is sent once: its button is pending (v-pending) while the app is added.
async function install(plugin) {
  if (busyId.value) return;
  // The home's API credentials (D-93) are its owners' and admins' to enter: the app's page says so.
  if (plugin.credentials?.home && !managesHome.value) {
    openPlugin(plugin);
    return;
  }
  busyId.value = plugin.id;
  busyLabel.value = "Adding…";
  try {
    const result = await pluginsApi.install(plugin.id);
    plugins.value = result.plugins;
    const added = result.plugins.find((entry) => entry.id === plugin.id);
    // A coming-soon app is only noted as wanted: its page explains (D-33).
    if (plugin.soon) openPlugin(plugin);
    else if (plugin.credentials) signIn(added);
    else if (needsAccount(added)) {
      openPlugin(added);
      addingAccount.value = true;
    }
  } catch (error) {
    emit("failure", error);
  } finally {
    busyId.value = "";
  }
}

// The sign-in opens in a new tab (D-31) and the screen waits for the account (useSignInWatch).
const { pasteSignIn, pastedAddress, pasteProblem, finishing, watchSignIn, finishSignIn } = useSignInWatch({ open, plugins, showToast, reload: load });

function signIn(plugin, account = null) {
  const target = account || plugin.accounts.find((entry) => entry.status !== "connected") || plugin.accounts[0];
  if (plugin.credentials) {
    if (page.value !== "detail" || currentId.value !== plugin.id) openPlugin(plugin);
    enteringCredentials.value = target?.id || "";
    return;
  }
  openSignIn(paths.page("/connect", { surface: "account" }), plugin, target, router);
  if (signInInThisTab()) return;
  if (pasteSignIn.value && page.value !== "detail") openPlugin(plugin);
  showToast(`Sign-in for ${plugin.name} opened in its own window. It closes by itself once you're done.`);
  watchSignIn(plugin, target);
}

/** Credentials the app took: the list as it now stands, and who in the home it matched by email address. */
function credentialsSaved({ credentials, plugins: list }) {
  const accountId = enteringCredentials.value;
  plugins.value = list;
  enteringCredentials.value = "";
  const { app, label } = credentials;
  // A key whose kind the person picked (D-290): the home's acts as each person; their own, as them. Nobody is matched.
  const keyKind = list.flatMap((entry) => entry.accounts || []).find((account) => account.id === accountId)?.keyKind;
  if (keyKind) {
    showToast(keyKind === "home" ? `${app} is connected with the home's key: it acts as each person, by their sign-in address.` : `${app} is connected as ${label}, for you and your bots.`);
    return;
  }
  showToast(credentialsSavedWords(credentials));
}
// The home's account of an app connected with its API credentials, once connected: who each person is there.
const homeConnected = computed(() => (current.value?.credentials?.home ? current.value.accounts.find((account) => account.status === "connected") || null : null));

// The installed overview shows six apps, then "Show all N apps".
const showAllInstalled = ref(false);
const shownInstalled = computed(() => (showAllInstalled.value ? installed.value : installed.value.slice(0, OVERVIEW_LIMIT)));

// Tools: what the bot can do with a connected app, each switchable; closed by default.
const toolsOpen = ref(false);

async function setAction(plugin, action) {
  const enabled = !action.enabled;
  plugins.value = plugins.value.map((entry) => (entry.id === plugin.id
    ? { ...entry, actions: entry.actions.map((item) => (item.id === action.id ? { ...item, enabled } : item)) }
    : entry));
  try {
    plugins.value = (await pluginsApi.setAction(plugin.id, action.id, enabled)).plugins;
  } catch (error) {
    emit("failure", error);
    await load();
  }
}

/** An app people sign in to that has no account yet: adding it opens the Add account step, and Your apps says so. */
const needsAccount = (plugin) => Boolean((plugin.oauth || plugin.mcp) && !plugin.accounts.length);

async function uninstall(plugin) {
  confirmingUninstall.value = false;
  if (busyId.value) return;
  busyId.value = plugin.id;
  busyLabel.value = "Removing…";
  try {
    const result = await pluginsApi.uninstall(plugin.id);
    plugins.value = result.plugins;
  } catch (error) {
    emit("failure", error);
  } finally {
    busyId.value = "";
  }
}

async function copyShareLink(plugin) {
  try {
    await navigator.clipboard.writeText(`${window.location.origin}/?connect=${encodeURIComponent(plugin.id)}`);
    showToast(`Link to ${plugin.name} copied.`);
  } catch (error) {
    emit("failure", error);
  }
}

// An app's Information: each fact's term and its value, a pair a screen reader reads together (a description list: a
// term, then its definition).
const facts = computed(() => (current.value ? [
  ["Capabilities", current.value.info.capabilities],
  ["Developer", current.value.info.developer],
  ["Category", current.value.category],
  ["Website", current.value.info.website || "—"],
  ["Availability", availability(current.value)]
] : []));

// The dialog's name, as its page's heading says it: the catalogue, Your apps and skills, or the app or skill open.
const dialogName = computed(() => ({
  catalogue: "Connect apps",
  manage: "Your apps and skills",
  detail: current.value?.name,
  skill: skill.value?.name
})[page.value] || "Connect apps");

// Where the head's way back goes from a page inside the window: the catalogue, or Your apps and skills. The catalogue
// heads the window with its name instead.
const back = computed(() => ({
  detail: { page: "catalogue", name: "Connect apps" },
  manage: { page: "catalogue", name: "Connect apps" },
  skill: { page: "manage", name: "Your apps and skills" }
})[page.value] || null);

function openTemplates() {
  window.open(paths.page("/", { surface: "templates" }), "_blank", "noopener");
}
</script>

<template>
  <v-dialog v-model="open" width="auto" scrollable :fullscreen="phone" :aria-label="dialogName">
    <!-- Mercbot's dialog frame (docs/ui-style.md, section 6): a head with the catalogue's name, or the way back from a page
         inside it, and the close, first on a phone, which it fills. -->
    <div class="mb-apps-modal mb-ctemp" :class="{ 'mb-apps-modal--phone': phone, 'mb-ctemp--phone': phone }">
      <div class="mb-ctemp__head">
        <button v-if="phone" type="button" class="mb-ctemp__close" aria-label="Close" @click="open = false">
          <v-icon icon="$close" size="18" />
        </button>
        <button v-if="back" type="button" class="mb-ctemp__step-link mb-apps-modal__step" @click="page = back.page">
          <v-icon icon="$chevronLeft" size="16" /> {{ back.name }}
        </button>
        <h2 v-else class="mb-ctemp__title">Connect apps</h2>
        <span v-if="back" class="mb-apps-modal__spacer" />
        <button v-if="!phone" type="button" class="mb-ctemp__close" aria-label="Close" @click="open = false">
          <v-icon icon="$close" size="14" />
        </button>
      </div>

      <div class="mb-ctemp__body">
        <!-- Catalogue -->
        <div v-if="page === 'catalogue'" class="mb-apps-modal__page">
          <div class="mb-apps-modal__head">
            <!-- Named while the list loads too, when it shows no words; its count once it's in. -->
            <button type="button" class="mb-apps-modal__summary" :aria-label="loaded && !loadProblem ? `Your apps and skills: ${installed.length} connected` : 'Your apps and skills'" @click="page = 'manage'">
              <span class="mb-apps-modal__cluster">
                <MercbotPluginLogo v-for="plugin in installed.slice(0, 3)" :key="plugin.id" :plugin="plugin" :size="20" />
              </span>
              <span v-if="loaded && !loadProblem">{{ installed.length }} connected</span>
              <v-icon icon="$chevronRight" size="16" />
            </button>
          </div>

          <div class="mb-apps-modal__search-row">
            <div class="mb-apps-modal__search">
              <v-text-field v-model="query" class="mb-apps-modal__query" aria-label="Search apps and skills" placeholder="Search apps and skills" prepend-inner-icon="$search" variant="outlined" density="compact" hide-details>
                <template v-if="query" #append-inner>
                  <button type="button" class="mb-apps-modal__clear" @click="query = ''">Clear</button>
                </template>
              </v-text-field>
              <!-- What a search finds: a named group of buttons (each opens an app or a category), not a list box, whose
                   options a screen reader would look for and not find. -->
              <div v-if="query.trim()" class="mb-apps-modal__results" role="group" aria-label="Search results">
                <template v-if="results.length || categoryResults.length">
                  <p v-if="results.length" class="mb-apps-modal__results-label">Apps</p>
                  <button
                    v-for="plugin in results"
                    :key="plugin.id"
                    type="button"
                    class="mb-apps-modal__result"
                    @click="openPlugin(plugin)"
                  >
                    <MercbotPluginLogo :plugin="plugin" :size="22" />
                    <span class="mb-apps-modal__result-name">{{ plugin.name }}</span>
                    <v-icon icon="$chevronRight" size="16" />
                  </button>
                  <p v-if="found.length > results.length" class="mb-apps-modal__no-results" role="status">{{ `Showing ${results.length} of ${found.length} apps. Type more of a name to narrow them.` }}</p>
                  <p v-if="categoryResults.length" class="mb-apps-modal__results-label">Categories</p>
                  <button
                    v-for="name in categoryResults"
                    :key="name"
                    type="button"
                    class="mb-apps-modal__result"
                    @click="category = name; query = ''"
                  >
                    <span>{{ name }}</span>
                    <v-icon icon="$chevronRight" size="16" />
                  </button>
                </template>
                <p v-else class="mb-apps-modal__no-results">Nothing matches “{{ query.trim() }}”.</p>
              </div>
            </div>
            <MercbotPill class="mb-apps-modal__templates" @click="openTemplates">
              <MercbotAvatar v-if="mainBot" :bot="mainBot" :size="18" still />
              <span>Bot templates</span>
              <v-icon icon="$openInNew" size="14" />
            </MercbotPill>
          </div>

          <div class="mb-apps-modal__chips">
            <button
              v-for="name in ['All', ...MAIN_CATEGORIES]"
              :key="name"
              type="button"
              class="mb-filter-chip"
              :aria-pressed="category === name"
              @click="category = name"
            >
              {{ name }}
            </button>
            <MercbotMenu location="bottom start" :offset="4">
              <template #activator="{ props: moreProps }">
                <button
                  v-bind="moreProps"
                  type="button"
                  class="mb-filter-chip"
                  :class="{ 'mb-filter-chip--chosen': MORE_CATEGORIES.includes(category) }"
                >
                  {{ MORE_CATEGORIES.includes(category) ? category : "More" }}
                  <v-icon icon="$expand" size="14" />
                </button>
              </template>
              <template #default="{ menu }">
                <v-list v-bind="menu" density="compact" class="py-1" width="180">
                  <v-list-item
                    v-for="name in MORE_CATEGORIES"
                    :key="name"
                    role="menuitemradio"
                    :aria-checked="String(category === name)"
                    min-height="32"
                    class="px-3"
                    @click="category = name"
                  >
                    <span class="mb-apps-modal__menu-text">{{ name }}</span>
                  </v-list-item>
                </v-list>
              </template>
            </MercbotMenu>
          </div>

          <div class="mb-apps-modal__scroll">
            <!-- Until the list answers, its loading state; an empty section says so only once the answer is in. -->
            <v-skeleton-loader v-if="!loaded" type="list-item-avatar-two-line@4" class="mb-apps-modal__skeleton" aria-hidden="true" />
            <v-alert v-else-if="loadProblem" type="error" variant="tonal" density="compact" class="mb-apps-modal__problem">
              {{ loadProblem }}
              <template #append><v-btn variant="text" size="small" @click="retryLoad">Try again</v-btn></template>
            </v-alert>
            <section v-for="section in loaded && !loadProblem ? sections : []" :key="section.title" class="mb-apps-modal__section">
              <div class="mb-apps-modal__section-head">
                <h3>{{ section.title }}</h3>
                <button v-if="section.viewAll" type="button" class="mb-apps-modal__view-all" @click="category = section.title">View all</button>
              </div>
              <p v-if="!section.plugins.length" class="mb-apps-modal__empty">Nothing here yet.</p>
              <div class="mb-apps-modal__grid">
                <div v-for="plugin in section.plugins" :key="plugin.id" class="mb-app-row">
                  <button type="button" class="mb-app-row__main" @click="openPlugin(plugin)">
                    <MercbotPluginLogo :plugin="plugin" />
                    <span class="mb-app-row__text">
                      <span class="mb-app-row__name">{{ plugin.name }} <span v-if="rowBadge(plugin)" class="mb-badge" role="img" :aria-label="BADGES[plugin.badge]" :title="BADGES[plugin.badge]">{{ rowBadge(plugin) }}</span></span>
                    </span>
                  </button>
                  <MercbotPill
                    v-pending="busyId === plugin.id"
                    class="mb-app-row__action"
                    :class="{ 'mb-app-row__action--added': plugin.installed, 'mb-app-row__action--soon': plugin.soon }"
                    :disabled="plugin.installed || plugin.wanted"
                    :title="plugin.soon ? 'Coming soon: Ask for it tells Mercbot\'s team this home wants it' : ''"
                    @click="install(plugin)"
                  >
                    <v-icon v-if="plugin.installed" icon="$check" size="14" />
                    {{ busyId === plugin.id ? busyLabel : actionLabel(plugin) }}
                  </MercbotPill>
                </div>
              </div>
            </section>
          </div>
        </div>

        <!-- App detail -->
        <div v-else-if="page === 'detail' && current" class="mb-apps-modal__page mb-apps-modal__page--scroll">
          <div class="mb-detail__head">
            <MercbotPluginLogo :plugin="current" :size="56" />
            <div class="mb-detail__title">
              <!-- The badge says how a built app was tested (D-33): an app that's coming has none yet. -->
              <h2>{{ current.name }} <span v-if="!current.soon" class="mb-badge" role="img" :aria-label="BADGES[current.badge]" :title="BADGES[current.badge]">{{ BADGE_WORDS[current.badge] || current.badge }}</span> <v-icon icon="$link" size="16" class="mb-detail__glyph" /></h2>
              <a class="mb-detail__source" :href="serverUrl(`/api/plugins/${current.id}/source`)" target="_blank" rel="noopener">
                View source <v-icon icon="$openInNew" size="12" />
              </a>
            </div>
            <MercbotPill class="mb-detail__pill" @click="copyShareLink(current)">
              <v-icon icon="$link" size="16" /> Share
            </MercbotPill>
            <MercbotPill
              v-if="current.soon"
              v-pending="busyId === current.id"
              class="mb-detail__pill"
              :tone="current.wanted ? 'neutral' : 'dark'"
              :disabled="current.wanted"
              @click="install(current)"
            >
              {{ current.wanted ? "Asked for" : "Ask for it" }}
            </MercbotPill>
            <MercbotPill
              v-else-if="current.installed ? current.canRemove : !(current.credentials?.home && !managesHome)"
              v-pending="busyId === current.id"
              class="mb-detail__pill"
              :tone="current.installed ? 'neutral' : 'dark'"
              @click="current.installed ? (confirmingUninstall = true) : install(current)"
            >
              {{ busyId === current.id ? busyLabel : current.installed ? "Remove from this home" : "Add to this home" }}
            </MercbotPill>
          </div>
          <div v-if="confirmingUninstall" class="mb-detail__confirm" role="group" aria-label="Remove from this home">
            <span>{{ uninstallQuestion }}</span>
            <MercbotPill @click="confirmingUninstall = false">Keep</MercbotPill>
            <MercbotPill tone="danger" @click="uninstall(current)">Remove</MercbotPill>
          </div>
          <p class="mb-detail__description">{{ current.description }}</p>
          <p v-if="current.soon" class="mb-detail__soon">
            <strong>Coming soon.</strong> Mercbot's connection to {{ current.name }} is being prepared<template v-if="current.wanted">, and we've noted that you want it</template>. Meanwhile your bots can still use {{ current.name }}'s website in their browser: just ask them.
          </p>

          <p v-if="current.credentials?.home && !managesHome && !homeConnected" class="mb-detail__soon">
            An owner or admin of {{ homeName }} connects {{ current.name }} with its API credentials, for everyone in the home.
          </p>

          <!-- A coming-soon app has no sign-in yet, so no accounts to show or sign in to. Every account's line reads the same
             way, for every app (D-110): its name and address, who can use it, how it stands, and the bin. -->
          <section v-if="!current.soon && (signsIn(current) || current.accounts.length)" class="mb-detail__group">
            <h3>Accounts</h3>
            <div class="mb-detail__box">
              <div v-for="account in current.accounts" :key="account.id" class="mb-detail__row mb-detail__row--account" data-testid="account-line">
                <div class="mb-detail__account-main">
                  <v-text-field
                    v-if="renamingAccountId === account.id"
                    v-model="accountName"
                    class="mb-detail__account-input"
                    aria-label="Account label"
                    maxlength="80"
                    autofocus
                    @keydown.enter.prevent="commitAccountRename(account)"
                    @keydown.esc.stop.prevent="renamingAccountId = ''"
                    @blur="commitAccountRename(account)"
                    variant="outlined" density="compact" hide-details
                  />
                  <button
                    v-else
                    type="button"
                    class="mb-detail__account"
                    :aria-label="`Rename ${accountTitle(account)}`"
                    :disabled="!lineOf(account).canChange"
                    @click="startAccountRename(account)"
                  >
                    <span class="mb-detail__account-text">{{ accountTitle(account) }}</span>
                    <v-icon v-if="lineOf(account).canChange" icon="$edit" size="12" />
                  </button>
                  <span class="mb-detail__home">
                    <v-icon icon="$home" size="12" />{{ lineOf(account).who }}<template v-if="lineOf(account).addedBy"> Added by {{ lineOf(account).addedBy }}.</template><template v-if="lineOf(account).onlyNote"> {{ lineOf(account).onlyNote }}</template>
                  </span>
                  <!-- The switch of the person who connected it (D-319): on, everyone else in the home, and their bots, only read it. -->
                  <span v-if="lineOf(account).ownSwitch" class="mb-detail__only-me">
                    <MercbotSwitch
                      :model-value="account.onlyConnectorWrites === true"
                      :label="`Only I can send or change things with this account (${accountTitle(account)})`"
                      :disabled="switching === account.id"
                      @update:model-value="chooseOnlyConnectorWrites(account, $event)"
                    />
                    <span>Only I can send or change things with this account</span>
                  </span>
                  <!-- Signed in through the copy's GitHub App (D-128): where it's installed, and where to choose its repositories. -->
                  <span v-if="account.github" class="mb-detail__home">
                    {{ account.github.reaches.length ? `Mercbot's GitHub App is on ${account.github.reaches.map((entry) => entry.account).join(", ")}.` : "Mercbot's GitHub App isn't installed on GitHub yet." }}
                    <a :href="account.github.chooseUrl" target="_blank" rel="noopener">{{ account.github.reaches.length ? "Choose repositories" : "Install on GitHub" }}</a>
                  </span>
                </div>
                <div class="mb-detail__account-actions">
                  <template v-if="removingAccount === account.id">
                    <span class="mb-detail__needs-auth">{{ lineOf(account).removeQuestion }}</span>
                    <MercbotPill :disabled="removing === account.id" @click="removingAccount = ''">Keep</MercbotPill>
                    <MercbotPill v-pending="removing === account.id" tone="danger" @click="removeAccount(account)">{{ removing === account.id ? "Removing…" : "Remove" }}</MercbotPill>
                  </template>
                  <template v-else>
                    <span
                      :class="account.status === 'connected' ? 'mb-detail__connected' : 'mb-detail__needs-auth'"
                      :title="account.status === 'more-access' ? 'Signed in before this app asked for more access; it works with what it has until signed in again' : undefined"
                    >{{ lineOf(account).status }}</span>
                    <template v-if="lineOf(account).canChange">
                      <MercbotPill v-if="current.credentials && account.status === 'connected' && lineOf(account).entersKey" @click="signIn(current, account)">{{ linksOnly(current) ? "Change link" : "Change credentials" }}</MercbotPill>
                      <MercbotPill v-else-if="lineOf(account).signIn && !addingAccount" @click="signIn(current, account)">
                        {{ lineOf(account).signIn }}
                      </MercbotPill>
                      <button
                        type="button"
                        class="mb-detail__bin"
                        :aria-label="`Remove ${accountTitle(account)}`"
                        title="Remove"
                        @click="removingAccount = account.id"
                      >
                        <v-icon icon="$delete" size="16" />
                      </button>
                    </template>
                  </template>
                </div>
              </div>
              <MercbotCredentialsForm
                v-if="current.credentials && enteringCredentials && current.accounts.some((account) => account.id === enteringCredentials)"
                :key="enteringCredentials"
                :plugin="current"
                :account="current.accounts.find((account) => account.id === enteringCredentials)"
                :manages-home="managesHome"
                :home-name="homeName"
                @saved="credentialsSaved"
                @cancel="enteringCredentials = ''"
              />
              <MercbotAddAccount
                v-if="addingAccount"
                :key="current.id"
                class="mb-detail__new-account"
                :plugin="current"
                :home-name="homeName"
                :busy="adding"
                @add="addAccount(current, $event)"
                @cancel="addingAccount = false"
              />
              <button
                v-else-if="signsIn(current) && !(current.credentials?.home && !managesHome)"
                type="button"
                class="mb-detail__add-account"
                @click="addingAccount = true"
              >
                + Add account
              </button>
            </div>
            <form v-if="pasteSignIn && !current.soon && !current.credentials && current.accounts.some((account) => account.status !== 'connected')" class="mb-detail__paste" @submit.prevent="finishSignIn">
              <label for="mb-paste-address">Signing in didn't come back here? Paste the whole address the sign-in tab ended on.</label>
              <div class="mb-detail__paste-row">
                <v-text-field id="mb-paste-address" v-model="pastedAddress" placeholder="http://…/api/connections/callback?…" autocomplete="off" spellcheck="false" variant="outlined" density="compact" hide-details />
                <MercbotPill v-pending="finishing" type="submit" :disabled="!pastedAddress.trim()">{{ finishing ? "Finishing…" : "Finish" }}</MercbotPill>
              </div>
              <span v-if="pasteProblem" class="mb-detail__paste-problem" role="alert">{{ pasteProblem }}</span>
            </form>
          </section>

          <MercbotAppPeople v-if="homeConnected" :key="homeConnected.id" :plugin="current" :account="homeConnected" :manages-home="managesHome" />

          <MercbotRequestPace
            v-if="current.limits && current.accounts.some(working)"
            :plugin="current"
            :accounts="current.accounts.filter(working)"
            @changed="plugins = $event"
          />

          <section v-if="current.actions?.length && current.accounts.some(working)" class="mb-detail__group">
            <h3>Tools</h3>
            <div class="mb-detail__box">
              <button type="button" class="mb-detail__row mb-tools__head" :aria-expanded="toolsOpen" @click="toolsOpen = !toolsOpen">
                <span>{{ enabledCount(current) }} of {{ current.actions.length }} enabled</span>
                <v-icon :icon="toolsOpen ? '$collapse' : '$expand'" size="18" />
              </button>
              <div v-if="toolsOpen" class="mb-tools__list">
                <p v-if="!managesHome" class="mb-tools__note">An owner or admin of the home switches its tools.</p>
                <div v-for="action in current.actions" :key="action.id" class="mb-tools__row">
                  <span>{{ action.name }}</span>
                  <MercbotSwitch :model-value="action.enabled" :label="action.name" :disabled="!managesHome" @update:model-value="setAction(current, action)" />
                </div>
              </div>
            </div>
          </section>

          <!-- What the app teaches the bots, in words; its connectors' and skills' code names are its source's (View source). -->
          <section v-if="current.skills.length" class="mb-detail__group">
            <h3>What your bots learn</h3>
            <div class="mb-detail__box">
              <div v-for="entry in current.skills" :key="entry.name" class="mb-detail__row mb-detail__row--item">
                <v-icon icon="$check" size="16" />
                <span class="mb-detail__item-name">{{ entry.description }}</span>
              </div>
            </div>
          </section>

          <section class="mb-detail__group">
            <h3>Information</h3>
            <dl class="mb-detail__box">
              <div v-for="[term, value] in facts" :key="term" class="mb-detail__info">
                <dt>{{ term }}</dt>
                <dd>{{ value }}</dd>
              </div>
            </dl>
          </section>
        </div>

        <!-- Manage -->
        <div v-else-if="page === 'manage'" class="mb-apps-modal__page mb-apps-modal__page--scroll">
          <h2 class="mb-apps-modal__title">Your apps and skills</h2>
          <!-- Until the list answers, its loading state, not the sentences of an empty list. -->
          <v-skeleton-loader v-if="!loaded" type="list-item-avatar-two-line@4" class="mb-apps-modal__skeleton" aria-hidden="true" />
          <v-alert v-else-if="loadProblem" type="error" variant="tonal" density="compact" class="mb-apps-modal__problem">
            {{ loadProblem }}
            <template #append><v-btn variant="text" size="small" @click="retryLoad">Try again</v-btn></template>
          </v-alert>
          <section v-if="loaded && !loadProblem" class="mb-detail__group">
            <h3>Installed</h3>
            <p v-if="!installed.length" class="mb-apps-modal__empty">No apps added yet.</p>
            <div class="mb-apps-modal__grid">
              <div v-for="plugin in shownInstalled" :key="plugin.id" class="mb-app-row">
                <button type="button" class="mb-app-row__main" @click="openPlugin(plugin)">
                  <MercbotPluginLogo :plugin="plugin" />
                  <span class="mb-app-row__text">
                    <span class="mb-app-row__name">{{ plugin.name }}</span>
                    <span class="mb-app-row__description">{{ parts(plugin) }}</span>
                  </span>
                </button>
                <!-- Only a status: the app's page, which the row opens, has the one control that signs in (D-110). -->
                <span v-if="worstState(plugin) === 'connected'" class="mb-detail__connected">Connected</span>
                <span v-else-if="signsIn(plugin)" class="mb-detail__needs-auth">{{ needsAccount(plugin) ? "No account yet" : "Needs sign-in" }}</span>
              </div>
            </div>
            <button v-if="installed.length > OVERVIEW_LIMIT && !showAllInstalled" type="button" class="mb-apps-modal__show-all" @click="showAllInstalled = true">
              Show all {{ installed.length }} apps
            </button>
          </section>
          <section v-if="loaded && !loadProblem" class="mb-detail__group">
            <h3 ref="skillsHeading">Private skills</h3>
            <p v-if="!skills.length" class="mb-apps-modal__empty">Skills your bots learn will show up here.</p>
            <p v-else class="mb-apps-modal__hint">Open a skill to change its name, description or instructions.</p>
            <div class="mb-apps-modal__grid">
              <button v-for="entry in skills" :key="entry.id" type="button" class="mb-app-row mb-app-row__main" @click="openSkill(entry)">
                <span class="mb-skill-icon"><v-icon icon="$description" size="20" /></span>
                <span class="mb-app-row__text">
                  <span class="mb-app-row__name">{{ entry.name }}</span>
                  <span class="mb-app-row__description">Made by your bots · {{ entry.description }}</span>
                </span>
              </button>
            </div>
          </section>
        </div>

        <!-- Private skill -->
        <div v-else-if="page === 'skill' && skill" class="mb-apps-modal__page mb-apps-modal__page--scroll">
          <div class="mb-detail__head">
            <span class="mb-skill-icon mb-skill-icon--large"><v-icon icon="$description" size="28" /></span>
            <div class="mb-detail__title">
              <h2>{{ skill.name }}</h2>
              <span class="mb-detail__source">Private skill</span>
            </div>
            <MercbotMenu location="bottom end" :offset="4">
              <template #activator="{ props: publishProps }">
                <MercbotPill v-bind="publishProps" class="mb-detail__pill">
                  Publish <v-icon icon="$expand" size="14" />
                </MercbotPill>
              </template>
              <template #default="{ menu }">
                <v-list v-bind="menu" density="compact" class="py-1" width="220">
                  <v-list-item role="menuitem" aria-disabled="true" :tabindex="-1" min-height="32" class="px-3" disabled>
                    <span class="mb-apps-modal__menu-text">Sharing skills is coming later</span>
                  </v-list-item>
                </v-list>
              </template>
            </MercbotMenu>
            <MercbotPill tone="danger" class="mb-detail__pill" @click="deleteSkill">
              {{ confirmingDelete ? "Delete for good?" : "Delete skill" }}
            </MercbotPill>
          </div>
          <v-text-field v-model="skillDraft.name" class="mb-field" label="Name" maxlength="80" variant="outlined" density="comfortable" hide-details="auto" />
          <v-text-field v-model="skillDraft.description" class="mb-field" label="Description" maxlength="240" variant="outlined" density="comfortable" hide-details="auto" />
          <v-textarea v-model="skillDraft.instructions" class="mb-field" label="Instructions" rows="10" variant="outlined" density="comfortable" hide-details="auto" />
          <div class="mb-skill-foot">
            <MercbotPill tone="dark" class="mb-detail__pill" :disabled="!skillChanged" @click="saveSkill">Save</MercbotPill>
          </div>
        </div>

        <Transition name="mb-toast">
          <div v-if="toast" class="mb-apps-toast" role="status">
            <v-icon icon="$checkCircleFilled" size="16" class="mb-apps-toast__icon" />
            <span class="mb-apps-toast__text">{{ toast }}</span>
            <button type="button" class="mb-apps-toast__close" aria-label="Dismiss" @click="toast = ''">
              <v-icon icon="$close" size="14" />
            </button>
          </div>
        </Transition>
      </div>
    </div>
  </v-dialog>
</template>

<style scoped src="./MercbotChangeTemplateDialog.css"></style>
<style scoped src="./MercbotAppsModal.css"></style>
<style scoped src="./MercbotAppsModalDetail.css"></style>
