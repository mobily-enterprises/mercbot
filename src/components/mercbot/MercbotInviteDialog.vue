<script setup>
import { computed, inject, ref, watch } from "vue";
import SelectField from "@jskit-ai/http-web/client/components/SelectField";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotPill from "./MercbotPill.vue";
import { saidByServer } from "./accountApi.js";
import { CHAT_CARD_HOST_KEY, NO_CHAT_CARD_HOST } from "./chatCardHost.js";
import { chatTitle } from "./chatView.js";
import { inviteChoices } from "./chatMenus.js";
import { useHomes } from "./homesApi.js";
import { initialsOf } from "./messageAuthors.js";
import { invitePrefill } from "./openTarget.js";
import { invitationsOn, inviteIntoRoom } from "./roomInvitations.js";

// Invite (plan 4.6), from a room's header and right after a private room is made: the home's people and bots not in it
// yet, picked as chips in one field that filters as the person types. A room's people invite people and bots ("Invite"):
// in a public room, which everyone in the home can open already, whoever they invite joins it and has it in their list.
// Someone reading a public room without being in it invites bots only ("Invite a bot"). Its Invite emits each pick, for the
// shell to add one by one. It is the shared dialog frame (MercbotDialogFrame.vue), which decides whether it shows as a
// dialog or as a card in the chat, and gives focus back as it closes.
const open = defineModel({ type: Boolean, default: false });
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

// Someone new, by email (amazing mode, J10, plan item 40): where this copy invites people into homes, the home's owners
// and admins (who send its invitations, D-36) invite an address from a room's card, which sends the home's one invitation
// that brings them into the home and this room (roomInvitations.js); until they join they stand greyed in the room's
// picture. Mercbot's "invite anna@x.com" opens the card with the address filled in (openTarget.js invitePrefill), which
// only the person's own Send sends. Classic's Invite stays as it was: Settings → Home invites people into the home.
const { manages } = useHomes();
/** The chat's place for cards (chatCardHost.js), there only in amazing mode. @type {import("./chatCardHost.js").ChatCardHost} */
const cards = inject(CHAT_CARD_HOST_KEY, NO_CHAT_CARD_HOST);
const ROLES = Object.freeze([{ title: "Member", value: "member" }, { title: "Admin", value: "admin" }]);
const byEmail = ref(false);
const email = ref("");
const role = ref("member");
const sending = ref(false);
const problem = ref("");
// An invitation that went out with no email: its link, for the person to share themselves.
const shared = ref(null);
const copied = ref(false);
// The invitation went (shared as a link, or the room couldn't keep it): the card is done, and Send never sends it again.
const finished = ref(false);

const picked = ref([]);
// A pick clears what was typed and closes the suggestions; typing again opens them for the next.
const menu = ref(false);
watch(picked, () => {
  menu.value = false;
});
// The open list is at most three rows of people and bots high. As a dialog on a computer it stops above the dialog's
// foot, in the room kept for it under the field (.mb-invite__fields--picking), so it never covers Invite: a click on
// Invite while the list is open lands on Invite.
const LIST_HEIGHT = 208;
const menuProps = { maxHeight: LIST_HEIGHT };
// What's typed in the field: Vuetify shows the words for no choices when nothing left matches it, too.
const search = ref("");

const privateRoom = computed(() => props.chat?.kind === "private");
// People are offered to the room's own people (chatRights addPeople): a public room's reader who isn't in it adds bots.
const withPeople = computed(() => Boolean(props.chat) && !props.chat.visiting && !props.chat.everyone);
const heading = computed(() => (withPeople.value ? "Invite" : "Invite a bot"));
// Whether someone new is invited from here: a room's own people who manage the home, in amazing mode, in a copy with
// invitations, never into a direct chat or the home's everyone chat (everyone who joins the home is in it).
const emails = computed(() => Boolean(cards.on?.value) && invitationsOn() && manages.value && withPeople.value
  && !props.chat?.directPerson && !props.chat?.directBotId && !props.chat?.everyone);
const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
// Each opening starts afresh: no picks, the address Mercbot filled in (then forgotten, so it fills in once), or none.
watch(open, (value) => {
  if (!value) return;
  picked.value = [];
  byEmail.value = false;
  email.value = "";
  role.value = "member";
  problem.value = "";
  shared.value = null;
  copied.value = false;
  finished.value = false;
  takePrefill();
}, { immediate: true });
// As a card it's in the chat, which the person may leave while it's open: it invites into the room it was opened for
// or nowhere, so it goes when another chat opens (a dialog over everything leaves no way to another chat).
watch(() => String(props.chat?.id ?? ""), (now, before) => {
  if (open.value && cards.on?.value && before && now !== before) open.value = false;
});
// Mercbot filling it in while it's open already.
watch(invitePrefill, () => {
  if (open.value) takePrefill();
});

/** The address Mercbot filled in, in the field (never sent), and forgotten. */
function takePrefill() {
  const prefill = invitePrefill.value;
  if (!prefill) return;
  invitePrefill.value = null;
  if (!prefill.email || !emails.value) return;
  byEmail.value = true;
  email.value = String(prefill.email);
}
const choices = computed(() => (props.chat
  ? inviteChoices(props.chat, { people: withPeople.value ? props.people : [], bots: props.bots, me: props.me })
  : []));
const name = computed(() => (props.chat ? chatTitle(props.chat, props.me) : ""));
const noDataText = computed(() => {
  const typed = (search.value ?? "").trim();
  if (typed) return `No one matches “${typed}”.`;
  return withPeople.value ? "Everyone is in this room already." : "Every bot is in this room already.";
});

/** Sends the one invitation into the home and this room; a link to share when no email went, else the card closes. */
async function sendInvitation() {
  const address = email.value.trim();
  if (!address || sending.value || finished.value) return;
  if (!ADDRESS.test(address)) {
    problem.value = "That doesn't look like an email address.";
    return;
  }
  sending.value = true;
  problem.value = "";
  try {
    const sent = await inviteIntoRoom({ chatId: String(props.chat.id), email: address, roleSid: role.value });
    if (sent.roomFailed) problem.value = `The invitation went, but “${name.value}” couldn't keep it: add them here once they join.`;
    if (sent.status !== "sent" && sent.link) shared.value = { email: address, link: sent.link };
    if (sent.roomFailed || shared.value) finished.value = true;
    else open.value = false;
  } catch (error) {
    problem.value = saidByServer(error, "That invitation couldn't be sent. Try again.");
  } finally {
    sending.value = false;
  }
}

async function copyLink() {
  try {
    await navigator.clipboard.writeText(shared.value.link);
    copied.value = true;
  } catch {
    problem.value = "Your browser wouldn't copy it: select the link and copy it yourself.";
  }
}

function submit() {
  if (byEmail.value) sendInvitation();
  else add();
}

function add() {
  const chosen = picked.value.map((value) => choices.value.find((choice) => choice.value === value)).filter(Boolean);
  if (!chosen.length) return;
  emit("add", chosen.map(({ kind, id }) => ({ kind, id })));
  open.value = false;
}
</script>

<template>
  <MercbotDialogFrame
    :open="open && Boolean(chat)"
    :title="heading"
    :width="480"
    :frame="{ class: 'mb-invite' }"
    form="mb-invite__body"
    @close="open = false"
    @submit="submit"
  >
    <!-- Someone new, by email: the home's one invitation, which brings them into this room too. -->
    <div v-if="byEmail" class="mb-invite__fields" data-testid="mb-invite-email">
      <p class="mb-invite__note">
        We'll email them an invitation to the home. Once they join, they're in “{{ name }}” too; until then they stand greyed in the room.
      </p>
      <v-text-field
        v-model="email"
        type="email"
        label="Their email"
        autocomplete="email"
        variant="outlined"
        density="comfortable"
        hide-details="auto"
        :disabled="sending || finished"
        autofocus
      />
      <SelectField
        v-model="role"
        :items="ROLES"
        item-title="title"
        item-value="value"
        label="They join as"
        variant="outlined"
        density="comfortable"
        hide-details
        :disabled="sending || finished"
      />
      <div v-if="shared" class="mb-invite__shared" role="status">
        <p class="mb-invite__note">No email went out to {{ shared.email }}: share this link with them. They're waiting to join.</p>
        <code class="mb-invite__link">{{ shared.link }}</code>
        <MercbotPill @click="copyLink">{{ copied ? "Copied" : "Copy link" }}</MercbotPill>
      </div>
      <p v-if="problem" class="mb-invite__problem" role="alert">{{ problem }}</p>
    </div>
    <div v-else class="mb-invite__fields mb-invite__fields--picking" :style="{ '--mb-invite-list': `${LIST_HEIGHT}px` }">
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
      <MercbotPill v-if="emails" class="mb-invite__new" @click="byEmail = true">Invite someone new by email</MercbotPill>
    </div>
    <template #actions>
      <template v-if="byEmail">
        <MercbotPill @click="finished ? (open = false) : (byEmail = false)">{{ finished ? "Done" : "Back" }}</MercbotPill>
        <MercbotPill v-if="!finished" type="submit" tone="dark" :disabled="!email.trim() || sending">Send</MercbotPill>
      </template>
      <template v-else>
        <MercbotPill @click="open = false">Cancel</MercbotPill>
        <MercbotPill type="submit" tone="dark" :disabled="!picked.length">Invite</MercbotPill>
      </template>
    </template>
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-invite__fields {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* Room under the field for its open list (LIST_HEIGHT, and a gap), so the list ends above the dialog's foot and never
   covers Invite. A phone's screen-high body has the room already; a card in the chat is not a dialog. */
.mb-invite:not(.mb-ctemp--phone):not(.mb-ctemp--card) .mb-invite__fields--picking {
  padding-bottom: calc(var(--mb-invite-list) + 12px);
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

.mb-invite__new {
  align-self: flex-start;
}

.mb-invite__shared {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}

.mb-invite__link {
  max-width: 100%;
  overflow-wrap: anywhere;
  font-size: 12px;
  user-select: all;
}

.mb-invite__problem {
  margin: 0;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-error));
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
