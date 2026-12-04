<script setup>
import { computed, inject, onBeforeUnmount, onMounted, ref } from "vue";
import MercbotPill from "@/components/mercbot/MercbotPill.vue";
import MercbotSwitch from "@/components/mercbot/MercbotSwitch.vue";
import { ICON_PATHS } from "./appRuntime.js";
import { problemWords, providerLogo, syncedWords, useLayerReads, useProviderConnect } from "./layerPart.js";
import { APP_SCREEN_KEY } from "./screenKeys.js";

// An `address_books` part (D-249): the address books of the home's connected Google and Outlook accounts the app may use,
// each account a card with its provider's logo and address, and each book (the account's whole contacts, or one of its
// groups, such as Work) a row with how many it holds and a switch that reads it into the home's contacts, or stops (its
// contacts stay). What's linked is the home's: everyone in it sees those contacts (the owner's rule), which the part says
// before anything is linked, with the way to share less, one group. A book being read is read on while the part is open,
// a page at a time, its count climbing, so a whole address book is in within a minute. A provider it can't reach says
// why, with the way to connect an account. Loading draws rows of their final size.
const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true }
});
/** @type {import("../../types.js").ScreenRuntime} */
const runtime = inject(APP_SCREEN_KEY);

const PROVIDERS = Object.freeze({
  Google: Object.freeze({ plugin: "google-contacts", name: "Google Contacts" }),
  Outlook: Object.freeze({ plugin: "outlook", name: "Outlook" }),
  CardDAV: Object.freeze({ plugin: "carddav", name: "CardDAV contacts" })
});
const title = computed(() => String(runtime.evaluate(props.node.title ?? "", {}) || "Your address books"));
const live = computed(() => runtime.version !== "draft");
const ask = (op, input) => runtime.addressBooks(props.path, op, input);
const { answer, failed, read, readOn } = useLayerReads(ask, live);
const pending = ref(new Set());

const accounts = computed(() => {
  const grouped = new Map();
  for (const book of answer.value?.books || []) {
    const key = `${book.provider}\n${book.account}`;
    if (!grouped.has(key)) grouped.set(key, { key, provider: book.provider, account: book.account, books: [] });
    grouped.get(key).books.push(book);
  }
  return [...grouped.values()];
});
const problems = computed(() => answer.value?.problems || []);
const nothing = computed(() => answer.value && !accounts.value.length);

/** A linked book still being read is read on (layerPart.js `useLayerReads`), and the app's records read again after. */
async function readOnThenShow(id) {
  await readOn(id);
  await runtime.loadAll({ quiet: true });
}
async function start() {
  await read();
  for (const book of answer.value?.books || []) if (book.linked && book.status?.reading) void readOnThenShow(book.linked);
}
onMounted(start);
// Back from connecting an account in another window, the part reads again.
const onFocus = () => {
  if (answer.value) void read();
};
onMounted(() => window.addEventListener("focus", onFocus));
onBeforeUnmount(() => window.removeEventListener("focus", onFocus));

const rowKey = (book) => `${book.provider}\n${book.account}\n${book.id}`;
async function toggle(book, on) {
  const key = rowKey(book);
  if (pending.value.has(key)) return;
  pending.value = new Set([...pending.value, key]);
  try {
    const done = on
      ? await ask("link", { provider: book.provider, account: book.account, id: book.id, name: book.name })
      : await ask("unlink", { id: book.linked });
    if (done !== null) {
      await read();
      await runtime.loadAll({ quiet: true });
      if (on && done?.done === false && !done.problem) void readOnThenShow(done.id);
    }
  } finally {
    pending.value = new Set([...pending.value].filter((entry) => entry !== key));
  }
}

const counted = (count) => `${Number(count).toLocaleString()} ${count === 1 ? "contact" : "contacts"}`;
function statusOf(book) {
  const status = book.status;
  if (!status) return { text: book.count === null ? "" : counted(book.count), tone: "" };
  if (status.problem) return { text: status.problem, tone: "error" };
  if (status.reading || !status.synced) {
    return { text: book.count ? `Reading contacts… ${status.contactsIn.toLocaleString()} of ${book.count.toLocaleString()}` : "Reading contacts…", tone: "", busy: true };
  }
  const synced = syncedWords(status.synced);
  return { text: `${synced} · ${counted(status.contactsIn)}`, tone: "" };
}
/** New contacts made anywhere in the home go to this linked address book first (D-253), one for the home; or, `off`, to none. */
async function newContactsTo(book, on = true) {
  const key = rowKey(book);
  if (pending.value.has(key)) return;
  pending.value = new Set([...pending.value, key]);
  try {
    if ((await ask("newContacts", { id: on ? book.linked : "" })) !== null) await read();
  } finally {
    pending.value = new Set([...pending.value].filter((entry) => entry !== key));
  }
}
const connect = useProviderConnect(PROVIDERS);
</script>

<template>
  <section class="app-books" :aria-label="title">
    <div class="app-books__head">
      <v-icon :icon="ICON_PATHS.person" size="20" aria-hidden="true" />
      <h3 class="app-books__title">{{ title }}</h3>
    </div>
    <p class="app-books__note">
      Contacts from an address book you link here come into the home's contacts, and everyone in the home sees them. To share
      fewer, link one group, such as Work, instead of the whole account.
    </p>

    <p v-if="!live" class="app-books__note">Publish the app to link address books.</p>
    <v-alert v-else-if="failed" type="error" variant="tonal" density="compact">
      Your address books couldn't be read.
      <template #append><v-btn variant="text" size="small" @click="read">Try again</v-btn></template>
    </v-alert>
    <div v-else-if="!answer" class="app-books__card" aria-busy="true">
      <div v-for="index in 3" :key="index" class="app-books__row">
        <v-skeleton-loader type="avatar" width="32" height="32" />
        <v-skeleton-loader type="text" class="app-books__grow" />
        <v-skeleton-loader type="button" width="44" />
      </div>
    </div>
    <template v-else>
      <div v-for="group in accounts" :key="group.key" class="app-books__card">
        <div class="app-books__account">
          <img :src="providerLogo(PROVIDERS[group.provider].plugin)" alt="" width="20" height="20">
          <span class="app-books__address">{{ group.account }}</span>
          <span class="app-books__provider">{{ PROVIDERS[group.provider].name }}</span>
        </div>
        <div v-for="book in group.books" :key="rowKey(book)" class="app-books__row">
          <span :class="['app-books__badge', book.linked && 'app-books__badge--linked']" aria-hidden="true">
            <v-icon :icon="book.primary ? ICON_PATHS.person : ICON_PATHS.tag" size="18" />
          </span>
          <span class="app-books__words">
            <span class="app-books__name">{{ book.primary ? "All contacts" : book.name }}</span>
            <span v-if="statusOf(book).text" :class="['app-books__status', statusOf(book).tone && `app-books__status--${statusOf(book).tone}`]">
              {{ statusOf(book).text }}
            </span>
            <span v-if="book.linked && book.status?.newContacts" class="app-books__new">
              <v-icon :icon="ICON_PATHS.check" size="14" aria-hidden="true" />New contacts go here
              <button
                type="button"
                class="app-books__choose"
                :aria-label="`Stop putting new contacts in ${book.name}`"
                :disabled="pending.has(rowKey(book))"
                @click="newContactsTo(book, false)"
              >
                Stop
              </button>
            </span>
            <button
              v-else-if="book.linked && !statusOf(book).busy && !book.status?.problem"
              type="button"
              class="app-books__choose"
              :disabled="pending.has(rowKey(book))"
              @click="newContactsTo(book)"
            >
              Put new contacts here
            </button>
            <v-progress-linear
              v-if="statusOf(book).busy"
              class="app-books__progress"
              color="primary"
              rounded
              :indeterminate="!book.count"
              :model-value="book.count ? (100 * book.status.contactsIn) / book.count : 0"
            />
          </span>
          <MercbotSwitch
            :model-value="Boolean(book.linked)"
            :label="book.linked ? `Stop reading ${book.name}` : `Link ${book.name}`"
            :disabled="pending.has(rowKey(book))"
            @update:model-value="toggle(book, $event)"
          />
        </div>
      </div>
      <div v-for="problem in problems" :key="problem.provider" class="app-books__card app-books__problem">
        <span class="app-books__words">
          <span class="app-books__name">{{ PROVIDERS[problem.provider].name }}</span>
          <span class="app-books__status">{{ problemWords(problem, PROVIDERS[problem.provider].name).text }}</span>
        </span>
        <MercbotPill v-if="problemWords(problem, PROVIDERS[problem.provider].name).connect" @click="connect(problem.provider)">
          Connect {{ PROVIDERS[problem.provider].name }}
        </MercbotPill>
      </div>
      <p v-if="nothing && !problems.length" class="app-books__note">No contacts account is connected yet.</p>
    </template>
  </section>
</template>

<style scoped>
.app-books {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
}
.app-books__head {
  display: flex;
  align-items: center;
  gap: 8px;
  color: rgb(var(--v-theme-on-surface));
}
.app-books__title {
  margin: 0;
  font-size: 16px;
  line-height: 24px;
  font-weight: 600;
}
.app-books__note {
  margin: 0;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-books__card {
  display: flex;
  flex-direction: column;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 12px;
  background: rgb(var(--v-theme-surface));
  overflow: hidden;
}
.app-books__account {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 16px;
  border-bottom: 1px solid rgb(var(--v-theme-outline-variant));
}
.app-books__address {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  line-height: 18px;
  font-weight: 600;
}
.app-books__provider {
  font-size: 12px;
  line-height: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-books__row,
.app-books__problem {
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  min-height: 64px;
  padding: 8px 16px;
}
.app-books__row + .app-books__row {
  border-top: 1px solid rgb(var(--v-theme-outline-variant));
}
.app-books__badge {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: rgb(var(--v-theme-surface-container-high));
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-books__badge--linked {
  background: rgb(var(--v-theme-primary-container));
  color: rgb(var(--v-theme-on-primary-container));
}
.app-books__words,
.app-books__grow {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.app-books__name {
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface));
}
.app-books__status {
  font-size: 12px;
  line-height: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-books__status--error {
  color: rgb(var(--v-theme-error));
}
.app-books__new,
.app-books__choose {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  align-self: flex-start;
  margin-top: 2px;
  font-size: 12px;
  line-height: 16px;
  color: rgb(var(--v-theme-primary));
}
.app-books__choose {
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: none;
  font-weight: 600;
  cursor: pointer;
}
.app-books__choose:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}
.app-books__choose:disabled {
  opacity: 0.38;
  cursor: default;
}
.app-books__progress {
  max-width: 240px;
  margin-top: 4px;
}
</style>
