<script setup>
import { computed, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import MercbotAddAccount from "./MercbotAddAccount.vue";
import MercbotCredentialsForm from "./MercbotCredentialsForm.vue";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotPill from "./MercbotPill.vue";
import MercbotPluginLogo from "./MercbotPluginLogo.vue";
import MercbotSwitch from "./MercbotSwitch.vue";
import { saidByServer } from "./accountApi.js";
import { CHOICES_SHOWN, accountBadges, accountCardOffers, connectChoices, signInAgainCount } from "./accountsCards.js";
import { accountTitle, credentialsSavedWords } from "./appsCatalogue.js";
import { useHomes } from "./homesApi.js";
import { openSignIn, pluginsApi } from "./pluginsApi.js";
import { signInInThisTab } from "./signInReturn.js";
import { useAppAccounts } from "./useAppAccounts.js";
import { useSignInWatch } from "./useSignInWatch.js";

// Your accounts as cards (amazing mode, D-322; C-CONN-01…07, 10, 17; G-9): the menu's Connect an account opens it
// straight away, with no words sent as the person. On top, the home's accounts as app badges, each saying how it stands
// ("Sign in again" on one waiting for the person, and their count at the head); each opens that account's own card: its
// one line (who uses it, how it stands), Rename, Sign in again, Change credentials, the "Only I" switch and Remove, as
// Connect accounts' line offers them (accountsCards.js accountCardOffers). "+ Connect another" lists the apps one can
// connect as badges; one chosen opens its one-account card: the Add account step (MercbotAddAccount.vue, as a bot's
// connect card holds it), then the sign-in, or for an app connected with API credentials its form, right in the card.
// It's one card on the shared dialog frame, whose inner card has a way back to Your accounts. Classic keeps Connect
// accounts' window (MercbotAppsModal.vue): the shell shows this one in amazing mode only.
const props = defineProps({
  open: { type: Boolean, required: true }
});
const emit = defineEmits(["close"]);
const router = useRouter();
const paths = usePaths();
const { current: currentHome } = useHomes();
const homeName = computed(() => currentHome.value?.name || "this home");
const where = computed(() => ({ homeName: homeName.value }));

const plugins = ref([]);
const loaded = ref(false);
// What the person reads when the list didn't load (the server's refusal, else Mercbot's words), or "".
const loadProblem = ref("");
const managesHome = ref(false);
// What the card says after a step: done (`said`, a status) or refused (`problem`, an alert, the step kept to try again).
const said = ref("");
const problem = ref("");
const say = (text) => {
  said.value = text;
  problem.value = "";
};
const onFailure = (error) => {
  said.value = "";
  problem.value = saidByServer(error, "That didn't work. Try again.");
};

// The card open inside Your accounts: an account's ({ pluginId, accountId }), an app's to connect ({ pluginId,
// accountId: "" }), or none.
const chosen = ref(null);
const chosenPlugin = computed(() => (chosen.value ? plugins.value.find((plugin) => plugin.id === chosen.value.pluginId) || null : null));
const chosenAccount = computed(() => (chosen.value?.accountId ? chosenPlugin.value?.accounts.find((account) => account.id === chosen.value.accountId) || null : null));
const offers = computed(() => (chosenAccount.value ? accountCardOffers(chosenAccount.value, chosenPlugin.value, where.value) : null));
// An app connected with API credentials has its form in the account's card while it's being entered.
const enteringCredentials = ref("");
const choosing = ref(false);
const query = ref("");
const showAllChoices = ref(false);

const {
  adding, removingAccount, removing, removeAccount, addAccount,
  renamingAccountId, accountName, startAccountRename, commitAccountRename,
  switching, chooseOnlyConnectorWrites
} = useAppAccounts({ plugins, signIn, onFailure });
const { pasteSignIn, pastedAddress, pasteProblem, finishing, watchSignIn, finishSignIn } =
  useSignInWatch({ open: computed(() => props.open), plugins, showToast: say, reload: load });

const badges = computed(() => accountBadges(plugins.value, where.value));
const againCount = computed(() => signInAgainCount(badges.value));
const connectedCount = computed(() => badges.value.filter((badge) => badge.state === "connected").length);
const choices = computed(() => connectChoices(plugins.value, { managesHome: managesHome.value, query: query.value }));
const shownChoices = computed(() => (showAllChoices.value || query.value.trim() ? choices.value : choices.value.slice(0, CHOICES_SHOWN)));
const title = computed(() => {
  if (!chosenPlugin.value) return "Your accounts";
  return chosen.value.accountId ? chosenPlugin.value.name : `Connect ${chosenPlugin.value.name}`;
});

async function load() {
  // An answer that came meanwhile (a sign-in's, a rename's) is newer than this read and stays.
  const shown = plugins.value;
  try {
    const result = await pluginsApi.list();
    if (plugins.value === shown) plugins.value = result.plugins;
    // A home with no account yet has nothing above the apps to connect: they show at once, an app the next tap (J8).
    if (!accountBadges(plugins.value, where.value).length) choosing.value = true;
    pasteSignIn.value = Boolean(result.pasteSignIn);
    managesHome.value = Boolean(result.managesHome);
    loadProblem.value = "";
  } catch (error) {
    loadProblem.value = saidByServer(error, "Your accounts didn't load.");
  }
  loaded.value = true;
}

function retryLoad() {
  loaded.value = false;
  load();
}

watch(() => props.open, (open) => {
  if (!open) return;
  chosen.value = null;
  choosing.value = false;
  query.value = "";
  showAllChoices.value = false;
  said.value = "";
  problem.value = "";
  load();
}, { immediate: true });

// An account removed (here, or by someone else meanwhile) has no card left: back to Your accounts.
watch(chosenAccount, (account) => {
  if (!account && chosen.value?.accountId && loaded.value) chosen.value = null;
});

/** Opens a badge's card: its account's, or, for an app with no account yet, its one-account card. */
function openBadge(badge) {
  openCard(badge.plugin, badge.account);
}

function openCard(plugin, account = null) {
  chosen.value = { pluginId: plugin.id, accountId: account?.id || "" };
  enteringCredentials.value = "";
  removingAccount.value = "";
  renamingAccountId.value = "";
  said.value = "";
  problem.value = "";
}

/** "Sign in again (n)": the first account waiting for the person, in its card. */
function openFirstAgain() {
  const first = badges.value.find((badge) => badge.state === "again");
  if (first) openBadge(first);
}

function back() {
  chosen.value = null;
  said.value = "";
  problem.value = "";
}

// The sign-in opens in a window of its own (D-31) and the card waits for the account (useSignInWatch), which becomes
// the card's account; an app connected with API credentials (D-93) has its form in the card instead.
function signIn(plugin, account) {
  chosen.value = { pluginId: plugin.id, accountId: account?.id || "" };
  if (plugin.credentials) {
    enteringCredentials.value = account?.id || "";
    return;
  }
  openSignIn(paths.page("/connect", { surface: "account" }), plugin, account, router);
  if (signInInThisTab()) return;
  say(`Sign-in for ${plugin.name} opened in its own window. It closes by itself once you're done.`);
  watchSignIn(plugin, account);
}

/** Credentials the app took: the list as it now stands, and who in the home it matched by email address. */
function credentialsSaved({ credentials, plugins: list }) {
  const keyKind = chosenAccount.value?.keyKind;
  plugins.value = list;
  enteringCredentials.value = "";
  const { app, label } = credentials;
  if (keyKind) say(keyKind === "home" ? `${app} is connected with the home's key: it acts as each person, by their sign-in address.` : `${app} is connected as ${label}, for you and your bots.`);
  else say(credentialsSavedWords(credentials));
}
</script>

<template>
  <MercbotDialogFrame :open="open" :title="title" :width="560" :frame="{ class: 'mb-accounts-card' }" @close="emit('close')">
    <button v-if="chosen" type="button" class="mb-accounts-card__back" @click="back">
      <v-icon icon="$arrowBack" size="16" /> Back to Your accounts
    </button>

    <!-- Until the list answers, its loading state; a list that didn't load says so, with Try again. -->
    <v-skeleton-loader v-if="!loaded" type="list-item-avatar-two-line@3" class="mb-accounts-card__loading" aria-hidden="true" />
    <v-alert v-else-if="loadProblem" type="error" variant="tonal" density="compact">
      {{ loadProblem }}
      <template #append><v-btn variant="text" size="small" @click="retryLoad">Try again</v-btn></template>
    </v-alert>

    <!-- An account's own card: its one line, and what the person may do with it. -->
    <div v-else-if="chosenAccount" class="mb-accounts-card__one" data-testid="account-card">
      <div class="mb-accounts-card__head">
        <MercbotPluginLogo :plugin="chosenPlugin" :size="40" />
        <div class="mb-accounts-card__names">
          <v-text-field
            v-if="renamingAccountId === chosenAccount.id"
            v-model="accountName"
            aria-label="Account label"
            maxlength="80"
            autofocus
            @keydown.enter.prevent="commitAccountRename(chosenAccount)"
            @keydown.esc.stop.prevent="renamingAccountId = ''"
            @blur="commitAccountRename(chosenAccount)"
            variant="outlined" density="compact" hide-details
          />
          <p v-else class="mb-accounts-card__name">
            {{ accountTitle(chosenAccount) }}
            <button v-if="offers.rename" type="button" class="mb-accounts-card__icon" :aria-label="`Rename ${accountTitle(chosenAccount)}`" @click="startAccountRename(chosenAccount)">
              <v-icon icon="$edit" size="14" />
            </button>
          </p>
          <p class="mb-accounts-card__state" :class="`mb-accounts-card__state--${chosenAccount.status === 'connected' ? 'connected' : 'waiting'}`">{{ offers.line.status }}</p>
        </div>
      </div>
      <p class="mb-accounts-card__note">
        {{ offers.line.who }}<template v-if="offers.line.addedBy"> Added by {{ offers.line.addedBy }}.</template><template v-if="offers.line.onlyNote"> {{ offers.line.onlyNote }}</template>
      </p>
      <!-- The switch of the person who connected it (D-319). -->
      <div v-if="offers.ownSwitch" class="mb-accounts-card__switch">
        <span>Only I can send or change things with this account</span>
        <MercbotSwitch
          :model-value="chosenAccount.onlyConnectorWrites === true"
          :label="`Only I can send or change things with this account (${accountTitle(chosenAccount)})`"
          :disabled="switching === chosenAccount.id"
          @update:model-value="chooseOnlyConnectorWrites(chosenAccount, $event)"
        />
      </div>
      <MercbotCredentialsForm
        v-if="chosenPlugin.credentials && enteringCredentials === chosenAccount.id"
        :key="enteringCredentials"
        :plugin="chosenPlugin"
        :account="chosenAccount"
        :manages-home="managesHome"
        :home-name="homeName"
        @saved="credentialsSaved"
        @cancel="enteringCredentials = ''"
      />
      <div v-else-if="removingAccount === chosenAccount.id" class="mb-accounts-card__actions" role="group" :aria-label="`Remove ${accountTitle(chosenAccount)}`">
        <span class="mb-accounts-card__question">{{ offers.line.removeQuestion }}</span>
        <MercbotPill :disabled="removing === chosenAccount.id" @click="removingAccount = ''">Keep</MercbotPill>
        <MercbotPill v-pending="removing === chosenAccount.id" tone="danger" @click="removeAccount(chosenAccount)">{{ removing === chosenAccount.id ? "Removing…" : "Remove" }}</MercbotPill>
      </div>
      <div v-else-if="offers.remove || offers.signIn || offers.changeCredentials" class="mb-accounts-card__actions">
        <MercbotPill v-if="offers.remove" tone="danger" @click="removingAccount = chosenAccount.id">Remove</MercbotPill>
        <MercbotPill v-if="offers.changeCredentials" @click="signIn(chosenPlugin, chosenAccount)">{{ offers.changeCredentials }}</MercbotPill>
        <MercbotPill v-if="offers.signIn" tone="dark" @click="signIn(chosenPlugin, chosenAccount)">{{ offers.signIn }}</MercbotPill>
      </div>
      <!-- A copy only reachable from its own machine: the address the sign-in tab ended on, pasted (D-31). -->
      <form v-if="pasteSignIn && !chosenPlugin.credentials && chosenAccount.status !== 'connected'" class="mb-accounts-card__paste" @submit.prevent="finishSignIn">
        <v-text-field v-model="pastedAddress" label="Signing in didn't come back here? Paste the address it ended on." autocomplete="off" spellcheck="false" variant="outlined" density="compact" hide-details />
        <MercbotPill v-pending="finishing" type="submit" :disabled="!pastedAddress.trim()">{{ finishing ? "Finishing…" : "Finish" }}</MercbotPill>
        <span v-if="pasteProblem" class="mb-accounts-card__problem" role="alert">{{ pasteProblem }}</span>
      </form>
    </div>

    <!-- An app's one-account card: its Add account step, then its sign-in or its credentials, here. -->
    <div v-else-if="chosenPlugin && !chosen.accountId" class="mb-accounts-card__one" data-testid="connect-card">
      <div class="mb-accounts-card__head">
        <MercbotPluginLogo :plugin="chosenPlugin" :size="40" />
        <p class="mb-accounts-card__note">{{ chosenPlugin.description }}</p>
      </div>
      <MercbotAddAccount
        :key="chosenPlugin.id"
        class="mb-accounts-card__add"
        :plugin="chosenPlugin"
        :home-name="homeName"
        :busy="adding"
        :problem="problem"
        @add="addAccount(chosenPlugin, $event)"
        @cancel="back"
      />
    </div>

    <!-- Your accounts: the home's accounts as badges, then the apps to connect. -->
    <div v-else class="mb-accounts-card__list" data-testid="accounts-list">
      <div class="mb-accounts-card__summary">
        <span>{{ connectedCount }} connected</span>
        <MercbotPill v-if="againCount" class="mb-accounts-card__again" @click="openFirstAgain">Sign in again ({{ againCount }})</MercbotPill>
      </div>
      <p v-if="!badges.length" class="mb-accounts-card__note">No accounts connected yet. Connect one below and your bots can use it.</p>
      <ul v-else class="mb-accounts-card__badges" aria-label="Your accounts">
        <li v-for="badge in badges" :key="badge.key">
          <button
            type="button"
            class="mb-accounts-card__badge"
            :class="`mb-accounts-card__badge--${badge.state}`"
            :aria-label="`${badge.plugin.name}: ${badge.title}, ${badge.words}`"
            data-testid="account-badge"
            @click="openBadge(badge)"
          >
            <MercbotPluginLogo :plugin="badge.plugin" :size="40" />
            <span class="mb-accounts-card__badge-title">{{ badge.account ? badge.title : badge.plugin.name }}</span>
            <span class="mb-accounts-card__badge-state">{{ badge.words }}</span>
          </button>
        </li>
      </ul>

      <MercbotPill v-if="!choosing" class="mb-accounts-card__more" @click="choosing = true">+ Connect another</MercbotPill>
      <section v-else class="mb-accounts-card__choices" aria-label="Connect another">
        <h3 class="mb-accounts-card__heading">Connect another</h3>
        <v-text-field v-model="query" aria-label="Search accounts" placeholder="Search accounts" prepend-inner-icon="$search" variant="outlined" density="compact" hide-details />
        <p v-if="!choices.length" class="mb-accounts-card__note">Nothing matches “{{ query.trim() }}”.</p>
        <ul v-else class="mb-accounts-card__badges" aria-label="Accounts to connect">
          <li v-for="plugin in shownChoices" :key="plugin.id">
            <button type="button" class="mb-accounts-card__badge" data-testid="connect-badge" @click="openCard(plugin)">
              <MercbotPluginLogo :plugin="plugin" :size="40" />
              <span class="mb-accounts-card__badge-title">{{ plugin.name }}</span>
            </button>
          </li>
        </ul>
        <button v-if="shownChoices.length < choices.length" type="button" class="mb-accounts-card__show-all" @click="showAllChoices = true">
          Show all {{ choices.length }}
        </button>
      </section>
    </div>

    <p v-if="said" class="mb-accounts-card__said" role="status">{{ said }}</p>
    <p v-if="problem && !(chosenPlugin && !chosen.accountId)" class="mb-accounts-card__problem" role="alert">{{ problem }}</p>
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-accounts-card__back {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 4px;
  min-height: 44px;
  margin-bottom: 4px;
  padding: 0 4px;
  font-size: 13px;
  color: rgb(var(--v-theme-primary));
}

.mb-accounts-card__loading {
  background: transparent;
}

.mb-accounts-card__one,
.mb-accounts-card__list,
.mb-accounts-card__choices {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.mb-accounts-card__head {
  display: flex;
  align-items: center;
  gap: 12px;
}

.mb-accounts-card__names {
  flex: 1;
  min-width: 0;
}

.mb-accounts-card__name {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  line-height: 24px;
  overflow-wrap: anywhere;
}

.mb-accounts-card__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  min-height: 44px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-accounts-card__state {
  margin: 2px 0 0;
  font-size: 13px;
}

.mb-accounts-card__state--connected {
  color: rgb(var(--v-theme-success));
}

.mb-accounts-card__state--waiting {
  color: rgb(var(--v-theme-warning));
}

.mb-accounts-card__note,
.mb-accounts-card__question {
  margin: 0;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-accounts-card__switch {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 13px;
}

.mb-accounts-card__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.mb-accounts-card__paste {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.mb-accounts-card__add {
  padding: 0;
}

.mb-accounts-card__summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 14px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-accounts-card__heading {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

/* The accounts and apps as badges: tiles of at least 88px, their logo on top, then their name and how they stand. */
.mb-accounts-card__badges {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.mb-accounts-card__badge {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  width: 100%;
  min-height: 88px;
  padding: 10px 6px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 16px;
  background: rgb(var(--v-theme-surface));
  text-align: center;
}

.mb-accounts-card__badge:hover {
  background: rgb(var(--v-theme-surface-container-high));
}

.mb-accounts-card__badge:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

/* One waiting for the person to sign in again: a ring in the warning role (P11). */
.mb-accounts-card__badge--again {
  border-color: rgb(var(--v-theme-warning));
  box-shadow: inset 0 0 0 1px rgb(var(--v-theme-warning));
}

.mb-accounts-card__badge-title {
  max-width: 100%;
  overflow: hidden;
  font-size: 13px;
  font-weight: 400;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-accounts-card__badge-state {
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-accounts-card__badge--again .mb-accounts-card__badge-state {
  color: rgb(var(--v-theme-warning));
}

.mb-accounts-card__more {
  align-self: flex-start;
}

.mb-accounts-card__show-all {
  align-self: flex-start;
  min-height: 44px;
  font-size: 13px;
  color: rgb(var(--v-theme-primary));
}

.mb-accounts-card__said {
  margin: 0;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface));
}

.mb-accounts-card__problem {
  margin: 0;
  font-size: 13px;
  color: rgb(var(--v-theme-error));
}
</style>
