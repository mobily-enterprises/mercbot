<script setup>
import { computed, ref } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotConfirmDialog from "./MercbotConfirmDialog.vue";
import MercbotPill from "./MercbotPill.vue";
import { botFace, computerLine, controlLine, leaderLine, leaderOf } from "./chatView.js";
import { PHASE_WORDS } from "./computerStart.js";
import { COMPUTER_GREY } from "@/theme/palettes.js";

// A chat's one computer (D14, D16, D-197), as MercbotChatComputers reads it: "This chat's computer", the bot that runs
// it (the chat's leader), that it belongs to the chat and who can use it, what's signed in on it, and Watch, Take over
// and Hand back. While a person has it, no bot acts on it. As the server has it (computerControl.js), anyone in the
// chat can take it over, from its leader or from the person who has it, and anyone in the chat can hand it back.
// `status` is computerApi.status's answer, null until it comes; when it didn't come (`failed`), Try again asks again.
// Reset, for whoever may (`canReset`), asks first and starts the computer afresh. An archived chat's computer (D-101)
// can only be watched, and handed back while someone has it: the server refuses the rest, so it isn't offered.
// It says whether the computer is Off, Starting… (with its step) or On, with Turn on and Turn off (plan item 14), which
// its parent sends; Turn off is held while someone else is using it. Watch on a computer that's off asks first.
const props = defineProps({
  chat: { type: Object, required: true },
  me: { type: String, default: "" },
  homeName: { type: String, default: "this home" },
  status: { type: Object, default: null },
  failed: { type: Boolean, default: false },
  handingBack: { type: Boolean, default: false },
  canReset: { type: Boolean, default: false },
  resetting: { type: Boolean, default: false },
  // A Turn on or Turn off under way: "on", "off" or "".
  turning: { type: String, default: "" }
});
const emit = defineEmits(["open-live", "hand-back", "reset", "retry", "turn-on", "turn-off"]);
const askingReset = ref(false);
// Watch (or Watch small) on a computer that's off, asked first: the live view it would open, or null.
const askingWatch = ref(null);

const leader = computed(() => leaderOf(props.chat));
// The computer drawn as its leader's face in grey.
const face = computed(() => ({ ...(leader.value ? botFace(leader.value) : { id: "", name: "" }), color: COMPUTER_GREY }));
const where = computed(() => ({ chatId: String(props.chat.id) }));

const off = computed(() => props.status?.state === "asleep");
/** Off, On, or Starting… with the step its start is at (computerStarts.js shown), as the computer's server says. */
const stateLine = computed(() => {
  const status = props.status;
  if (!status) return "";
  if (status.state === "asleep") return "Off";
  if (status.state === "awake") return "On";
  const start = status.start;
  return start?.step ? `Starting… ${PHASE_WORDS[start.phase] || PHASE_WORDS.waking}, step ${start.step} of ${start.steps}` : "Starting…";
});
/** Watch: at once on a computer that isn't off; on one that's off, after the person agrees to turn it on. */
function watchLive(view) {
  if (off.value && !archived.value) askingWatch.value = view;
  else emit("open-live", view);
}
function turnOnToWatch() {
  const view = askingWatch.value;
  askingWatch.value = null;
  emit("turn-on", where.value);
  if (view) emit("open-live", view);
}
const control = computed(() => props.status?.control || null);
const mine = computed(() => Boolean(control.value) && String(control.value.userId) === String(props.me));
const someoneElse = computed(() => Boolean(control.value) && !mine.value);
const signIns = computed(() => props.status?.signIns || []);
const archived = computed(() => Boolean(props.chat.archivedAt));
// While someone else has it: who, and that it can be taken over (not in an archived chat) or handed back to its leader.
const waitLine = computed(() => {
  const toLeader = leader.value ? ` to ${leader.value.name}` : "";
  const can = archived.value ? `You can hand it back${toLeader}` : `You can still take it over, or hand it back${toLeader}`;
  return `${controlLine(control.value, props.me)} of this chat's computer. ${can}.`;
});
const signInName = (signIn) => (signIn.kind === "coding" ? `${signIn.label} (coding)` : signIn.label);
</script>

<template>
  <div class="mb-chat-computer">
    <MercbotAvatar :bot="face" :size="32" :state="status?.state === 'asleep' ? 'asleep' : 'idle'" still />
    <div class="mb-chat-computer__body">
      <p class="mb-chat-computer__name">This chat's computer</p>
      <p v-if="leader" class="mb-chat-computer__leader">{{ leaderLine(chat) }}</p>
      <p class="mb-chat-computer__line">{{ computerLine(chat, homeName) }}</p>
      <p v-if="archived" class="mb-chat-computer__line">This chat is archived, so its computer can only be watched.</p>
      <p v-if="failed" class="mb-chat-computer__state">Its status didn't load.</p>
      <div v-else-if="!status" class="mb-chat-computer__loading" aria-busy="true">
        <span class="mb-chat-computer__hidden">Loading…</span>
        <v-skeleton-loader type="text" width="140" aria-hidden="true" />
      </div>
      <p v-else class="mb-chat-computer__state">
        {{ stateLine }}<template v-if="control"> · {{ controlLine(control, me) }}</template>
      </p>
      <template v-if="status">
        <p class="mb-chat-computer__label">Signed in on it</p>
        <ul v-if="signIns.length" class="mb-chat-computer__signins">
          <li v-for="signIn in signIns" :key="`${signIn.kind}-${signIn.label}`">{{ signInName(signIn) }}</li>
        </ul>
        <p v-else class="mb-chat-computer__none">Nothing yet.</p>
      </template>
      <div class="mb-chat-computer__actions">
        <MercbotPill @click="watchLive({ ...where, control: false })"><v-icon icon="$visibility" size="16" /> Watch</MercbotPill>
        <MercbotPill @click="watchLive({ ...where, control: false, small: true })">Watch small</MercbotPill>
        <template v-if="status && !archived">
          <MercbotPill v-if="off" v-pending="turning === 'on'" @click="emit('turn-on', where)">Turn on</MercbotPill>
          <MercbotPill v-else v-pending="turning === 'off'" :disabled="someoneElse" @click="emit('turn-off', where)">Turn off</MercbotPill>
        </template>
        <MercbotPill v-if="failed" @click="emit('retry')"><v-icon icon="$refresh" size="16" /> Try again</MercbotPill>
        <MercbotPill v-if="!mine && !archived" tone="dark" :disabled="!status" @click="emit('open-live', { ...where, control: true })">
          Take over
        </MercbotPill>
        <MercbotPill v-if="control" v-pending="handingBack" :tone="mine ? 'dark' : 'neutral'" @click="emit('hand-back', where)">
          {{ handingBack ? "Handing back…" : "Hand back" }}
        </MercbotPill>
        <v-btn
          v-if="canReset && !archived"
          size="small"
          variant="text"
          :disabled="someoneElse || !status"
          :loading="resetting"
          @click="askingReset = true"
        >
          Reset
        </v-btn>
      </div>
      <p v-if="someoneElse" class="mb-chat-computer__wait">
        {{ waitLine }}
      </p>
      <p v-if="canReset && !archived" class="mb-chat-computer__reset-note">
        Reset signs this computer out of everything and closes its pages; the chat and its files stay.
      </p>
    </div>
    <MercbotConfirmDialog
      v-model="askingReset"
      title="Reset this chat's computer?"
      text="Its browser closes, and what's signed in on it and its website data are cleared. This chat and its files stay."
      confirm-label="Reset"
      @confirm="emit('reset', where)"
    />
    <MercbotConfirmDialog
      :model-value="Boolean(askingWatch)"
      title="Turn it on to watch?"
      text="This chat's computer is off. It starts when you turn it on, which can take a minute."
      confirm-label="Turn on"
      :danger="false"
      @update:model-value="askingWatch = $event ? askingWatch : null"
      @confirm="turnOnToWatch"
    />
  </div>
</template>

<style scoped>
.mb-chat-computer__reset-note {
  margin: 6px 0 0;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
}

.mb-chat-computer {
  display: flex;
  gap: 12px;
  padding: 12px 0;
}

.mb-chat-computer__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.mb-chat-computer__name {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.mb-chat-computer__leader {
  margin: 0;
  font-size: 13px;
  line-height: 18px;
}

.mb-chat-computer__line,
.mb-chat-computer__state,
.mb-chat-computer__none,
.mb-chat-computer__wait {
  margin: 0;
  font-size: 12px;
  line-height: 17px;
  color: rgb(var(--v-theme-on-surface-variant));
}

/* Its status on its way: a line in its shape, read as "Loading…". */
.mb-chat-computer__loading :deep(.v-skeleton-loader) {
  background: transparent;
}

.mb-chat-computer__loading :deep(.v-skeleton-loader__text) {
  margin: 4px 0;
}

.mb-chat-computer__hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.mb-chat-computer__label {
  margin: 4px 0 0;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-chat-computer__signins {
  margin: 0;
  padding-left: 16px;
  font-size: 13px;
  line-height: 18px;
}

.mb-chat-computer__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin-top: 6px;
}
</style>
