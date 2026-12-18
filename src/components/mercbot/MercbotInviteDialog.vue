<script setup>
import { computed, ref, watch } from "vue";
import SelectField from "@jskit-ai/http-web/client/components/SelectField";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotPill from "./MercbotPill.vue";
import { chatTitle } from "./chatView.js";
import { inviteChoices } from "./chatMenus.js";
import { initialsOf } from "./messageAuthors.js";
import { useReturnFocus } from "./useReturnFocus.js";
import { usePhone } from "./usePhone.js";

// Invite (plan 4.6), from a room's header and right after a private room is made: the home's people and bots not in it
// yet, picked as chips in one field that filters as the person types. A room's people invite people and bots ("Invite"):
// in a public room, which everyone in the home can open already, whoever they invite joins it and has it in their list.
// Someone reading a public room without being in it invites bots only ("Invite a bot"). Its Invite emits each pick, for the
// shell to add one by one.
const open = defineModel({ type: Boolean, default: false });
useReturnFocus(open);
const props = defineProps({
  chat: { type: Object, default: null },
  // The home's people and bots (useTeam), the person among them.
  people: { type: Array, default: () => [] },
  bots: { type: Array, default: () => [] },
  me: { type: String, default: "" },
  // While the home's people or bots are still being read.
  loading: { type: Boolean, default: false }
});
const emit = defineEmits(["add"]);

const phone = usePhone();
const picked = ref([]);
watch(open, (value) => {
  if (value) picked.value = [];
});
// A pick clears what was typed and closes the suggestions; typing again opens them for the next.
const menu = ref(false);
watch(picked, () => {
  menu.value = false;
});
// The open list stops above the dialog's foot, in the room kept for it under the field (.mb-invite__fields' padding, from
// --mb-invite-list: three rows of people and bots), so it never covers Invite: a click on Invite while the list is open
// lands on Invite.
const LIST_HEIGHT = 208;
const menuProps = { maxHeight: LIST_HEIGHT };
// What's typed in the field: Vuetify shows the words for no choices when nothing left matches it, too.
const search = ref("");

const privateRoom = computed(() => props.chat?.kind === "private");
// People are offered to the room's own people (chatRights addPeople): a public room's reader who isn't in it adds bots.
const withPeople = computed(() => Boolean(props.chat) && !props.chat.visiting && !props.chat.everyone);
const heading = computed(() => (withPeople.value ? "Invite" : "Invite a bot"));
const choices = computed(() => (props.chat
  ? inviteChoices(props.chat, { people: withPeople.value ? props.people : [], bots: props.bots, me: props.me })
  : []));
const name = computed(() => (props.chat ? chatTitle(props.chat, props.me) : ""));
const noDataText = computed(() => {
  const typed = (search.value ?? "").trim();
  if (typed) return `No one matches “${typed}”.`;
  return withPeople.value ? "Everyone is in this room already." : "Every bot is in this room already.";
});

function add() {
  const chosen = picked.value.map((value) => choices.value.find((choice) => choice.value === value)).filter(Boolean);
  if (!chosen.length) return;
  emit("add", chosen.map(({ kind, id }) => ({ kind, id })));
  open.value = false;
}
</script>

<template>
  <v-dialog v-model="open" width="auto" :fullscreen="phone" :aria-label="heading">
    <div v-if="chat" class="mb-ctemp mb-invite" :class="{ 'mb-ctemp--phone': phone }">
      <div class="mb-ctemp__head">
        <h2 class="mb-ctemp__title">{{ heading }}</h2>
        <button type="button" class="mb-ctemp__close" aria-label="Close" @click="open = false">
          <v-icon icon="$close" :size="phone ? 18 : 14" />
        </button>
      </div>

      <form class="mb-ctemp__body mb-invite__body" @submit.prevent="add">
        <div class="mb-ctemp__scroll mb-invite__fields" :style="{ '--mb-invite-list': `${LIST_HEIGHT}px` }">
          <p class="mb-invite__note">
            {{ privateRoom
              ? `Whoever you invite to “${name}” sees everything said here, from its start.`
              : withPeople
                ? `Everyone in the home can open “${name}” already. Whoever you invite joins it, so it's in their list; a bot answers here.`
                : `Everyone in the home can open “${name}” already. A bot you invite answers here, and can be taken out again.` }}
          </p>
          <SelectField
            v-model="picked"
            v-model:menu="menu"
            v-model:search="search"
            :menu-props="menuProps"
            searchable
            clear-on-select
            :items="choices"
            :loading="loading"
            item-title="title"
            item-value="value"
            :label="withPeople ? 'People and bots' : 'Bots'"
            :no-data-text="noDataText"
            multiple
            chips
            closable-chips
            auto-select-first
            hide-details
            variant="outlined"
            density="comfortable"
            autofocus
          >
            <template #chip="{ props: chipProps, item }">
              <v-chip v-bind="chipProps" size="small">
                <template #prepend>
                  <MercbotAvatar v-if="item.bot" :bot="item.bot" :size="16" still class="mb-invite__face" />
                  <span v-else class="mb-invite__initials">{{ initialsOf(item.title) }}</span>
                </template>
                {{ item.title }}
              </v-chip>
            </template>
            <template #item="{ props: itemProps, item }">
              <v-list-item v-bind="itemProps" :subtitle="item.kind === 'bot' ? 'Bot' : 'Person'">
                <template #prepend>
                  <MercbotAvatar v-if="item.bot" :bot="item.bot" :size="24" still class="mb-invite__face" />
                  <span v-else class="mb-invite__initials mb-invite__initials--row">{{ initialsOf(item.title) }}</span>
                </template>
              </v-list-item>
            </template>
          </SelectField>
        </div>
        <div class="mb-ctemp__foot">
          <MercbotPill @click="open = false">Cancel</MercbotPill>
          <MercbotPill type="submit" tone="dark" :disabled="!picked.length">Invite</MercbotPill>
        </div>
      </form>
    </div>
  </v-dialog>
</template>

<style scoped src="./MercbotChangeTemplateDialog.css"></style>
<style scoped>
/* One field: as tall as it needs, not the size of a gallery. */
.mb-invite:not(.mb-ctemp--phone) {
  width: min(480px, calc(100vw - 48px));
  height: auto;
}

/* Room under the field for its open list (LIST_HEIGHT, and a gap), so the list ends above the foot and never covers
   Invite. A phone's screen-high body has the room already. */
.mb-invite:not(.mb-ctemp--phone) .mb-invite__fields {
  padding-bottom: calc(var(--mb-invite-list) + 12px);
}

.mb-invite__body {
  display: flex;
  flex-direction: column;
}

.mb-invite__fields {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* The field keeps its own height: Vuetify's inputs grow to fill their column, which on a phone is the whole screen. */
.mb-invite__fields > :deep(.v-input) {
  flex: none;
}

.mb-invite__note {
  margin: 0;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-invite__face {
  margin-right: 6px;
}

.mb-invite__initials {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  margin-right: 6px;
  border-radius: 50%;
  background: rgb(var(--v-theme-surface-container-highest));
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 11px;
  font-weight: 600;
  letter-spacing: -0.02em;
}

.mb-invite__initials--row {
  width: 24px;
  height: 24px;
  margin-right: 12px;
  letter-spacing: 0;
}
</style>
