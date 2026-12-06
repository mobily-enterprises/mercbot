<script setup>
import { computed, inject, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import MercbotPill from "./MercbotPill.vue";
import MercbotVaultItemDialog from "./MercbotVaultItemDialog.vue";
import MercbotVaultShown from "./MercbotVaultShown.vue";
import { accountApi, saidByServer } from "./accountApi.js";
import { chatsApi } from "./chatsApi.js";
import { MERCBOT_CHAT_KEY } from "./shellChat.js";
import { HAS_HIDDEN, useVaultReveal } from "./vaultReveal.js";

// A Vault card in a chat (D-263): one item of the home's Vault, as it is now, which a bot showed (vault_card); or an
// item it asked the person to add. Everyone in the chat sees the item and shows its hidden values (vaultReveal.js); the
// home's owners and admins change it, or add the one asked for, in the item's dialog. The bot never sees a value. One
// line opens Settings → Vault for everything else. Once the item asked for is added, the card shows it at once, and the
// chat's copy of the card is the one the server settled (the shell's replaceMessage), so Add is never offered again.
const props = defineProps({
  chatId: { type: String, required: true },
  message: { type: Object, required: true },
  manages: { type: Boolean, default: false }
});

const item = ref(null);
// "loading", "ready", "missing" (deleted since) or "failed" (with `problem`).
const state = ref("loading");
const problem = ref("");
// The item added here from a card that asked for it, until the chat's copy of the card names it too.
const addedId = ref("");
const asking = computed(() => !props.message.body.itemId && !addedId.value);
/** @type {import("./shellChat.js").ShellChat} */
const shellChat = inject(MERCBOT_CHAT_KEY);

async function load() {
  const id = props.message.body.itemId;
  if (!id) return;
  // The item added here is the one the card now names: shown already, it isn't read again.
  if (item.value && String(item.value.id) === String(id) && state.value === "ready") return;
  state.value = "loading";
  try {
    // Read with the other cards shown (accountApi.js); null once it's gone.
    item.value = await accountApi.vaultItem(id);
    state.value = item.value ? "ready" : "missing";
  } catch (error) {
    problem.value = saidByServer(error, "This item didn't load.");
    state.value = "failed";
  }
}
watch(() => props.message.body.itemId, load, { immediate: true });

const { shownId, values, pending, problem: showProblem, show, hide } = useVaultReveal();
const shown = computed(() => Boolean(item.value) && shownId.value === item.value.id);

/** What identifies the item, under its name. */
const detail = computed(() => {
  const data = item.value?.data || {};
  if (item.value?.kind === "login") return [data.website, data.username].filter(Boolean).join(" · ");
  if (item.value?.kind === "card") return `${data.brand} •••• ${data.last4}`;
  if (item.value?.kind === "secret") return "Secret";
  // Contact info: its name, email and phone, else its address (a contact may have only that).
  return [data.fullName, data.email, data.phone].filter(Boolean).join(" · ") || [data.address, data.city].filter(Boolean).join(", ") || "Contact info";
});
const KIND_WORDS = { login: "Login", secret: "Secret" };

// The item's dialog: changing the item shown, or adding the one asked for, through the chat so the card shows it.
// What the dialog changes is fixed as it opens: an Add stays an Add while it's open, even if the item is added elsewhere
// meanwhile (another tab, another owner), so its Save is refused in the server's words ("That card has already been
// dealt with.") and keeps what was typed, never turning into a Change of the other's item mid-typing.
const dialog = ref("");
const dialogItem = ref(null);
function edit() {
  dialogItem.value = item.value;
  dialog.value = item.value.kind;
}
function add() {
  dialogItem.value = null;
  dialog.value = props.message.body.kind;
}
const preset = computed(() => (props.message.body.kind === "login"
  ? { website: props.message.body.site || props.message.body.label }
  : { name: props.message.body.label }));
async function addThroughChat(kind, data) {
  const answer = await chatsApi.settleVaultCard(props.chatId, props.message.id, data);
  item.value = answer.item;
  state.value = "ready";
  addedId.value = String(answer.item.id);
  for (const settled of answer.messages || []) shellChat.replaceMessage(props.chatId, settled);
  return answer.item;
}
function saved(next) {
  hide();
  item.value = next;
  state.value = "ready";
}

// Settings → Vault, opened where the person is (the address's ?settings=, as Settings reads it).
const route = useRoute();
const router = useRouter();
function openVault() {
  router.replace({ query: { ...route.query, settings: "vault" } });
}
</script>

<template>
  <section class="mb-vault-card" :aria-label="`Vault: ${item?.label || message.body.label}`">
    <div class="mb-vault-card__head">
      <span class="mb-vault-card__icon"><v-icon icon="$encrypted" size="18" /></span>
      <span class="mb-vault-card__text">
        <span class="mb-vault-card__title">{{ item?.label || message.body.label }}</span>
        <span v-if="asking" class="mb-vault-card__detail">{{ KIND_WORDS[message.body.kind] }} to add to the vault{{ message.body.site ? ` · ${message.body.site}` : "" }}</span>
        <v-skeleton-loader v-else-if="state === 'loading'" type="text" width="160" class="mb-vault-card__skeleton" aria-hidden="true" />
        <span v-else-if="state === 'missing'" class="mb-vault-card__detail">No longer in the Vault.</span>
        <span v-else-if="state === 'failed'" class="mb-vault-card__detail mb-vault-card__detail--error" role="alert">{{ problem }}</span>
        <span v-else class="mb-vault-card__detail">{{ detail }}</span>
      </span>
      <span class="mb-vault-card__actions">
        <MercbotPill v-if="state === 'failed'" @click="load">Try again</MercbotPill>
        <template v-if="state === 'ready' && item">
          <MercbotPill v-if="HAS_HIDDEN.has(item.kind)" v-pending="pending === item.id" :data-vault-show="item.id" @click="shown ? hide() : show(item)">{{ shown ? "Hide" : "Show" }}</MercbotPill>
          <MercbotPill v-if="manages" tone="dark" @click="edit">Edit</MercbotPill>
        </template>
        <MercbotPill v-if="asking && manages" tone="dark" @click="add">Add</MercbotPill>
      </span>
    </div>
    <MercbotVaultShown v-if="shown && values" :item="item" :values="values" />
    <p v-if="item && showProblem.id === item.id" class="mb-vault-card__detail mb-vault-card__detail--error" role="alert">{{ showProblem.text }}</p>
    <p v-if="!manages && asking" class="mb-vault-card__note">Only owners and admins can add it to the Vault.</p>
    <p v-else-if="!manages && state === 'ready'" class="mb-vault-card__note">Only owners and admins can change this.</p>
    <p class="mb-vault-card__note">All items: <a href="?settings=vault" class="mb-vault-card__link" @click.prevent="openVault">Settings → Vault</a></p>
    <MercbotVaultItemDialog
      v-model="dialog"
      :item="dialogItem"
      :preset="preset"
      :submit="dialogItem ? undefined : addThroughChat"
      @saved="saved"
    />
  </section>
</template>

<style scoped>
.mb-vault-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  max-width: 480px;
  padding: 12px 16px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 12px;
  background: rgb(var(--v-theme-surface));
}

.mb-vault-card__head {
  display: flex;
  align-items: center;
  gap: 10px;
}

.mb-vault-card__icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: rgb(var(--v-theme-secondary-container));
  color: rgb(var(--v-theme-on-secondary-container));
}

.mb-vault-card__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.mb-vault-card__title {
  overflow: hidden;
  font-size: 14px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-vault-card__detail {
  margin: 0;
  overflow: hidden;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-vault-card__detail--error {
  color: rgb(var(--v-theme-error));
  white-space: normal;
}

/* The skeleton takes the detail line's height, so nothing moves when the item arrives. */
.mb-vault-card__skeleton {
  height: 16px;
  background: transparent;
}

.mb-vault-card__skeleton :deep(.v-skeleton-loader__text) {
  margin: 4px 0;
}

.mb-vault-card__actions {
  display: inline-flex;
  flex: none;
  gap: 6px;
}

.mb-vault-card__note {
  margin: 0;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-vault-card__link {
  color: rgb(var(--v-theme-link));
}

.mb-vault-card__link:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}
</style>
