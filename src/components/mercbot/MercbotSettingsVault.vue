<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import MercbotConfirmDialog from "./MercbotConfirmDialog.vue";
import MercbotIconButton from "./MercbotIconButton.vue";
import MercbotPill from "./MercbotPill.vue";
import MercbotVaultImport from "./MercbotVaultImport.vue";
import MercbotVaultItemDialog from "./MercbotVaultItemDialog.vue";
import MercbotVaultShown from "./MercbotVaultShown.vue";
import { accountApi, vaultName as vaultNameOf } from "./accountApi.js";
import { useVaultList } from "./vaultList.js";
import { HAS_HIDDEN, useVaultReveal } from "./vaultReveal.js";

// Settings → Vault (D-17, D-263): the home's vault, logins its bots can sign in with, and cards, secrets and contact info
// kept there. The server encrypts passwords, secrets' values, card numbers and codes; the list shows what identifies an
// item, and Show reveals one item's hidden values at a time to anyone in the home (vaultReveal.js). Only the home's owners
// and admins add, change and delete items (accountService.js mustManageVault): one at a time (MercbotVaultItemDialog,
// where contact info can be read from a photo) or from a CSV file (MercbotVaultImport). The list is read a page at a time,
// of the tab chosen and matching the search, which the server does (vaultList.js): rows' shapes while the first page is
// read, a read that failed said in place with Try again, and an empty tab told apart from a search that found nothing,
// which offers Clear search.
const create = defineModel("create", { type: String, default: "" });
const props = defineProps({
  // Whether the person looking is one of the home's owners or admins, and the home's name.
  manages: { type: Boolean, default: false },
  homeName: { type: String, default: "" }
});
const vaultName = computed(() => vaultNameOf(props.homeName));
const emit = defineEmits(["failure"]);

const { items, counts, tab, query, loaded, loadingMore, problem, searched, hasMore, load, more, added, changed, removed } =
  useVaultList({ onFailure: (error) => emit("failure", error) });
const TABS = [
  { value: "all", title: "All" },
  { value: "login", title: "Logins" },
  { value: "card", title: "Cards" },
  { value: "secret", title: "Secrets" },
  { value: "contact", title: "Contact info" }
];
const { shownId, values, pending, problem: showProblem, show, hide } = useVaultReveal();

onMounted(load);

// What an empty list says: that a search found nothing, or what the tab would hold and, for those who can, how to add it.
const KINDS = { login: "logins", card: "cards", secret: "secrets", contact: "contact info" };
const emptyWords = computed(() => {
  if (searched.value) return `Nothing matches “${searched.value}”.`;
  const how = props.manages ? " Use New item to add one." : "";
  if (tab.value === "all") return props.manages ? "Nothing saved yet. Use New item to add a login, a card, a secret or contact info." : "Nothing saved yet.";
  return `No ${KINDS[tab.value]} saved yet.${how}`;
});
function clearSearch() {
  query.value = "";
}

function summary(item) {
  if (item.kind === "login") return item.data.username || "Login";
  if (item.kind === "card") return [`${item.data.brand} •••• ${item.data.last4}`, `expires ${item.data.expiry}`, item.data.name].filter(Boolean).join(" · ");
  if (item.kind === "secret") return "Secret";
  return [item.data.fullName, item.data.address, item.data.city, item.data.email, item.data.phone].filter(Boolean).join(" · ");
}

// Deleting asks first, like Reset and Sign out. The question keeps the item's name while it closes.
const pendingDelete = ref(null);
const deleteName = ref("");
watch(pendingDelete, (item) => {
  if (item) deleteName.value = item.label;
}, { flush: "sync" });

async function remove(item) {
  if (shownId.value === item.id) hide();
  removed(item);
  try {
    await accountApi.deleteVaultItem(item.id);
  } catch (error) {
    emit("failure", error);
    load();
  }
}

// The item dialog: New item's kind from the title row's menu (`create`), or an item changed from its row. The menu is in
// Settings' head, which shows before this section's code has arrived, so a kind picked then is taken as it starts.
const dialog = ref("");
const editing = ref(null);
const importing = ref(false);
watch(create, (kind) => {
  if (!kind) return;
  create.value = "";
  if (kind === "import") {
    importing.value = true;
    return;
  }
  editing.value = null;
  dialog.value = kind;
}, { immediate: true });
function edit(item) {
  editing.value = item;
  dialog.value = item.kind;
}
function saved(item) {
  if (editing.value) {
    if (shownId.value === item.id) hide();
    changed(item);
  } else {
    added(item);
  }
}
</script>

<template>
  <section>
    <div class="mb-vault__bar">
      <v-tabs v-model="tab" density="compact" class="mb-tabs mb-vault__tabs" aria-label="Vault items">
        <v-tab v-for="entry in TABS" :key="entry.value" :value="entry.value">
          {{ entry.title }}&nbsp;<span class="mb-vault__count">{{ counts[entry.value] }}</span>
        </v-tab>
      </v-tabs>
      <v-text-field v-model="query" class="mb-vault__search" aria-label="Search the vault" placeholder="Search" prepend-inner-icon="$search" variant="outlined" density="compact" hide-details />
    </div>

    <v-alert v-if="problem" type="error" variant="tonal" density="compact" class="mb-vault__problem">
      {{ problem }}
      <template #append><v-btn variant="text" size="small" @click="load">Try again</v-btn></template>
    </v-alert>
    <!-- Rows of a real row's size while the first page is read, so the list stays where they were when it arrives: a
         label line and a description line, and the button a real row's height comes from (its icon buttons, Vuetify's
         small ones), there but unseen, never a button anyone reaches. -->
    <ul v-else-if="!loaded" class="mb-set-card mb-vault__list" aria-busy="true" aria-label="Loading the vault">
      <li v-for="row in 3" :key="row" class="mb-set-row mb-vault__row mb-vault__placeholder" aria-hidden="true">
        <span class="mb-set-row__text">
          <span class="mb-vault__bone mb-vault__bone--label" />
          <span class="mb-vault__bone mb-vault__bone--description" />
        </span>
        <span class="mb-vault__actions">
          <v-btn tag="span" icon size="small" variant="text" :ripple="false" disabled />
        </span>
      </li>
    </ul>
    <ul v-else-if="items.length" class="mb-set-card mb-vault__list">
      <li v-for="item in items" :key="item.id" class="mb-set-row mb-vault__row">
        <span class="mb-set-row__text">
          <span class="mb-set-row__label">{{ item.label }}</span>
          <span class="mb-set-row__description">{{ summary(item) }}</span>
        </span>
        <span class="mb-vault__actions">
          <MercbotIconButton
            v-if="HAS_HIDDEN.has(item.kind)"
            v-pending="pending === item.id"
            :data-vault-show="item.id"
            :icon="shownId === item.id ? '$visibilityOff' : '$visibility'"
            :label="shownId === item.id ? `Hide ${item.label}` : `Show ${item.label}`"
            tone="bare"
            size="small"
            @click="shownId === item.id ? hide() : show(item)"
          />
          <MercbotIconButton v-if="manages" icon="$edit" :label="`Change ${item.label}`" tone="bare" size="small" @click="edit(item)" />
          <MercbotIconButton v-if="manages" icon="$delete" :label="`Delete ${item.label}`" tone="bare" size="small" @click="pendingDelete = item" />
        </span>
        <MercbotVaultShown v-if="shownId === item.id && values" :item="item" :values="values" class="mb-vault__shown" />
        <p v-if="showProblem.id === item.id" class="mb-vault__show-problem" role="alert">{{ showProblem.text }}</p>
      </li>
    </ul>
    <div v-if="!problem && hasMore" class="mb-vault__more">
      <MercbotPill v-pending="loadingMore" @click="more">{{ loadingMore ? "Loading…" : "Show more" }}</MercbotPill>
    </div>
    <div v-else-if="!problem && loaded && !items.length" class="mb-vault__empty">
      <p>{{ emptyWords }}</p>
      <MercbotPill v-if="searched" @click="clearSearch">Clear search</MercbotPill>
    </div>
    <p class="mb-vault__footnote">{{ manages ? "" : "Owners and admins change the Vault. " }}Everyone in the home can show a saved password, secret or card. Your bots never see them: they sign in with a saved login, seeing only its username.</p>

    <MercbotConfirmDialog
      :model-value="Boolean(pendingDelete)"
      :title="`Delete ${deleteName}?`"
      :text="`It's removed from ${vaultName}, and its bots can't use it any more.`"
      dim
      @update:model-value="pendingDelete = null"
      @confirm="remove(pendingDelete)"
    />

    <MercbotVaultImport v-model="importing" @imported="load" />

    <MercbotVaultItemDialog v-model="dialog" :item="editing" @saved="saved" />
  </section>
</template>

<style scoped>
.mb-vault__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  max-width: 636px;
  margin-bottom: 16px;
}

/* Vuetify's tabs (docs/ui-style.md, section 6): on a phone they scroll in their own row, the search wrapping under. */
.mb-vault__tabs {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;
}

.mb-vault__count {
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-vault__search {
  flex: 0 1 220px;
}

.mb-vault__problem {
  max-width: 636px;
  margin-bottom: 16px;
}

.mb-vault__list {
  padding: 0;
  list-style: none;
}

.mb-vault__more {
  display: flex;
  justify-content: center;
  max-width: 636px;
  margin-bottom: 16px;
}

.mb-vault__empty {
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-items: center;
  justify-content: center;
  max-width: 636px;
  min-height: 160px;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
  text-align: center;
}

/* A row's buttons, and what Show reveals under its words (the row wraps). A long website, username or address wraps
   in the row's words, beside its buttons, never under them or past the card's edge. */
.mb-vault__row {
  flex-wrap: wrap;
}

.mb-vault__row .mb-set-row__text {
  overflow-wrap: anywhere;
}

/* A placeholder row's lines: a bone in each, its line's height with the bone's margins (20px for the label, 18px for
   the description). The row's height is its button's, as a real row's is. */
.mb-vault__bone {
  display: block;
  border-radius: 8px;
  background: rgba(var(--v-theme-on-surface), 0.08);
}

.mb-vault__bone--label {
  width: 40%;
  height: 14px;
  margin-top: 3px;
  margin-bottom: 3px;
}

.mb-vault__bone--description {
  width: 65%;
  height: 12px;
  margin-top: 3px;
  margin-bottom: 3px;
}

.mb-vault__actions {
  display: inline-flex;
  gap: 2px;
}

.mb-vault__shown {
  flex-basis: 100%;
}

.mb-vault__show-problem {
  flex-basis: 100%;
  margin: 4px 0 0;
  font-size: 12px;
  color: rgb(var(--v-theme-error));
}

.mb-vault__footnote {
  max-width: 636px;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
  text-align: center;
}

</style>
