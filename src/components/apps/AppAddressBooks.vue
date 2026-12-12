<script setup>
import { computed, inject, onMounted, useId } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import MercbotSwitch from "@/components/mercbot/MercbotSwitch.vue";
import { ICON_PATHS } from "./appRuntime.js";
import { byAccount, cardsOf, keeperOf, problemWords, rowLines, switchLabel, syncedWords, useLayerReads, usePendingRows, useProviderConnect, useProviderLogos } from "./layerPart.js";
import { APP_SCREEN_KEY } from "./screenKeys.js";

// An `address_books` part (D-249): the address books of the home's connected Google and Outlook accounts the app may use,
// each account a card with its provider's logo and address, and each book (the account's whole contacts, or one of its
// groups, such as Work) a row with how many it holds and a switch that reads it into the home's contacts, or stops (its
// contacts stay). What's linked is the home's: everyone in it sees those contacts (the owner's rule), which the part says
// before anything is linked, with the way to share less, one group. A book being read is read on while the part is open,
// a page at a time, its count climbing, so a whole address book is in within a minute. A provider it can't reach says
// why, with the way to connect an account. Loading draws rows of their final size. Its rows are an app's list items
// (docs/ui-style.md, section 6: a 40px avatar, 15px names, 14px supporting text, 56, 72 or 88px by their lines) and its
// buttons Material 3's, as every part's in an app's area.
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
const { answer, failed, read, readOn, retrying, retry } = useLayerReads(ask, live);
const { pending, whilePending } = usePendingRows();

const accounts = computed(() => byAccount(answer.value?.books || [], "books"));
/** Each account's card, then each provider it can't reach with the linked books still listed under it. */
const cards = computed(() => cardsOf(answer.value, "books"));
/** Who keeps a linked book, for the person using the part: read-only, with the reason beside it, when not theirs. */
const keeper = (book) => keeperOf(book.status, runtime.people, "contacts");
const reasonId = `${useId()}-keeper`;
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

const rowKey = (book) => `${book.provider}\n${book.account}\n${book.id}`;
const toggle = (book, on) => whilePending(rowKey(book), async () => {
  const done = on
    ? await ask("link", { provider: book.provider, account: book.account, id: book.id, name: book.name })
    : await ask("unlink", { id: book.linked });
  if (done === null) return;
  await read();
  await runtime.loadAll({ quiet: true });
  if (on && done?.done === false && !done.problem) void readOnThenShow(done.id);
});

const counted = (count) => `${Number(count).toLocaleString()} ${count === 1 ? "contact" : "contacts"}`;
function statusOf(book) {
  const status = book.status;
  if (!status) return { text: book.count === null ? "" : counted(book.count), tone: "" };
  if (status.problem) return { text: status.problem, tone: "error" };
  if (status.reading || !status.synced) {
    // A book that grew while it's read never shows more read than it holds.
    const holds = Math.max(book.count || 0, status.contactsIn);
    return { text: book.count ? `Reading contacts… ${status.contactsIn.toLocaleString()} of ${holds.toLocaleString()}` : "Reading contacts…", tone: "", busy: true };
  }
  const synced = syncedWords(status.synced);
  return { text: `${synced} · ${counted(status.contactsIn)}`, tone: "" };
}
/** New contacts made anywhere in the home go to this linked address book first (D-253), one for the home; or, `off`, to none. */
const newContactsTo = (book, on = true) => whilePending(rowKey(book), async () => {
  if ((await ask("newContacts", { id: on ? book.linked : "" })) !== null) await read();
});
const connect = useProviderConnect(PROVIDERS);
const logos = useProviderLogos();
/** The name a book's row shows: an account's whole contacts are "All contacts". */
const nameOf = (book) => (book.primary ? "All contacts" : book.name);
const labelOf = (book) => switchLabel(book.linked, nameOf(book), book.account);
/** A card's name, as a screen reader says the group: its account and provider, or the provider it can't reach. */
const cardName = (group) => (group.problem ? PROVIDERS[group.provider].name : `${group.account}, ${PROVIDERS[group.provider].name}`);
/** Whether a linked book can be made the one new contacts go to: read whole, with no problem. */
const canTakeNew = (book) => Boolean(book.linked && !statusOf(book).busy && !book.status?.problem && keeper(book).mine);
/** A row's lines (its name, its status, then its progress or its New contacts line), for the list item's height. */
const linesOf = (book) => rowLines(statusOf(book).text, keeper(book).words, statusOf(book).busy || (book.linked && book.status?.newContacts) || canTakeNew(book));
</script>

<template>
  <section class="app-layer" :aria-label="title">
    <div class="app-layer__head">
      <v-icon :icon="ICON_PATHS.person" size="20" aria-hidden="true" />
      <h3 class="app-layer__title">{{ title }}</h3>
    </div>
    <p class="app-layer__note">
      Contacts from an address book you link here come into the home's contacts, and everyone in the home sees them. To share
      fewer, link one group, such as Work, instead of the whole account.
    </p>

    <p v-if="!live" class="app-layer__note">Publish the app to link address books.</p>
    <v-alert v-else-if="failed" type="error" variant="tonal" density="compact">
      Your address books couldn't be read.
      <template #append><v-btn v-pending="retrying" variant="text" size="small" @click="retry">{{ retrying ? "Trying again…" : "Try again" }}</v-btn></template>
    </v-alert>
    <div v-else-if="!answer" class="app-layer__card" role="status" aria-busy="true">
      <!-- Rows of the final rows' sizes (the account's, then the books'), so nothing moves when they arrive. -->
      <div class="app-layer__account app-layer__placeholder app-layer__placeholder--account" aria-hidden="true">
        <span class="app-layer__bone app-layer__bone--logo" />
        <span class="app-layer__bone app-layer__bone--line" />
      </div>
      <!-- Each book with its count under its name. -->
      <div v-for="index in 3" :key="index" class="app-layer__row app-layer__row--two app-layer__placeholder" aria-hidden="true">
        <span class="app-layer__bone app-layer__bone--badge" />
        <span class="app-layer__bone app-layer__bone--line" />
        <span class="app-layer__bone app-layer__bone--switch" />
      </div>
      <span class="d-sr-only">Reading your address books…</span>
    </div>
    <template v-else>
      <div v-for="(group, groupIndex) in cards" :key="group.key" class="app-layer__card" role="group" :aria-label="cardName(group)">
        <div v-if="!group.problem" class="app-layer__account">
          <img
            v-if="logos.src(PROVIDERS[group.provider].plugin)"
            :src="logos.src(PROVIDERS[group.provider].plugin)"
            alt=""
            width="20"
            height="20"
            @error="logos.failed(PROVIDERS[group.provider].plugin)"
          >
          <v-icon v-else :icon="ICON_PATHS.person" size="20" aria-hidden="true" />
          <span class="app-layer__address">{{ group.account }}</span>
          <span class="app-layer__provider">{{ PROVIDERS[group.provider].name }}</span>
        </div>
        <div v-else class="app-layer__problem">
          <span class="app-layer__words">
            <span class="app-layer__name">{{ PROVIDERS[group.provider].name }}</span>
            <span class="app-layer__status">{{ problemWords(group.problem, PROVIDERS[group.provider].name).text }}</span>
          </span>
          <v-btn v-if="problemWords(group.problem, PROVIDERS[group.provider].name).connect" variant="tonal" color="primary" @click="connect(group.provider)">
            Connect {{ PROVIDERS[group.provider].name }}
          </v-btn>
        </div>
        <div v-for="(book, index) in group.books" :key="rowKey(book)" :class="['app-layer__row', `app-layer__row--${linesOf(book)}`]">
          <span :class="['app-layer__badge', book.linked && 'app-layer__badge--linked']" aria-hidden="true">
            <v-icon :icon="book.primary ? ICON_PATHS.person : ICON_PATHS.tag" size="24" />
          </span>
          <span class="app-layer__words">
            <span class="app-layer__name">{{ nameOf(book) }}</span>
            <span v-if="statusOf(book).text" :class="['app-layer__status', statusOf(book).tone && `app-layer__status--${statusOf(book).tone}`]">
              {{ statusOf(book).text }}
            </span>
            <span v-if="keeper(book).words" :id="`${reasonId}-${groupIndex}-${index}`" class="app-layer__status">{{ keeper(book).words }}</span>
            <span v-if="book.linked && book.status?.newContacts" class="app-layer__new">
              <span class="app-layer__new-words"><v-icon :icon="ICON_PATHS.check" size="16" aria-hidden="true" />New contacts go here</span>
              <v-btn
                v-if="keeper(book).mine"
                v-pending="pending.has(rowKey(book))"
                variant="text"
                color="primary"
                density="compact"
                class="app-layer__choose"
                :aria-label="`Stop putting new contacts in ${nameOf(book)}`"
                @click="newContactsTo(book, false)"
              >
                Stop
              </v-btn>
            </span>
            <v-btn
              v-else-if="canTakeNew(book)"
              v-pending="pending.has(rowKey(book))"
              variant="text"
              color="primary"
              density="compact"
              class="app-layer__choose app-layer__choose--alone"
              :aria-label="`Put new contacts here: ${nameOf(book)}`"
              @click="newContactsTo(book)"
            >
              Put new contacts here
            </v-btn>
            <v-progress-linear
              v-if="statusOf(book).busy"
              class="app-layer__progress"
              color="primary"
              rounded
              :aria-label="`Reading ${nameOf(book)}`"
              :indeterminate="!book.count"
              :model-value="book.count ? Math.min(100, (100 * book.status.contactsIn) / book.count) : 0"
            />
          </span>
          <MercbotSwitch
            :model-value="Boolean(book.linked)"
            :label="labelOf(book)"
            :disabled="pending.has(rowKey(book)) || !keeper(book).mine"
            :aria-describedby="keeper(book).mine ? undefined : `${reasonId}-${groupIndex}-${index}`"
            @update:model-value="toggle(book, $event)"
          />
        </div>
      </div>
      <p v-if="nothing && !problems.length" class="app-layer__note">No contacts account is connected yet.</p>
    </template>
  </section>
</template>

<style scoped src="./layerPart.css"></style>

<style scoped>
/* The Address books part's own: each book's 40px avatar, linked or not, and a book's reading progress. */
.app-layer__bone--badge {
  width: 40px;
  height: 40px;
  border-radius: 50%;
}
.app-layer__badge {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: rgb(var(--v-theme-surface-container-high));
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-layer__badge--linked {
  background: rgb(var(--v-theme-primary-container));
  color: rgb(var(--v-theme-on-primary-container));
}
.app-layer__progress {
  flex: none;
  max-width: 240px;
  margin-block: 8px;
}
</style>
