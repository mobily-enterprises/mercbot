<script setup>
import { computed, ref } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import MercbotPill from "./MercbotPill.vue";
import MercbotVncScreen from "./MercbotVncScreen.vue";
import { screenshotUrl } from "./computerApi.js";
import { useSharedScreen } from "./sharedScreen.js";

// "Your turn" card when a bot needs the person on the chat's computer (D14, D16, D-197). Only the person it asked
// settles it (D-46); anyone who can open the chat may take the computer over. Skip or I'm done is asked once: both are
// pending (v-pending) until the answer, and ready again if it didn't go through (the `settle` event's second argument).
// Take over is too: the chat's computer can take seconds to answer, so it says Taking over… until the shell is done
// (the `take-over` event's argument).
const props = defineProps({
  chatId: { type: String, required: true },
  message: { type: Object, required: true },
  me: { type: String, default: "" },
  // Whether this card shows the computer live: the chat's newest open card while no bot is working (D-187). An open
  // card that isn't folds to its row, its screen under the status line or in the newer card.
  live: { type: Boolean, default: true }
});
const emit = defineEmits(["take-over", "settle"]);

const pending = computed(() => props.message.body.status === "pending");
const mine = computed(() => !props.message.body.for || String(props.message.body.for.id) === props.me);
const shownLive = computed(() => pending.value && props.live);
const { state } = useSharedScreen(() => props.chatId, { active: shownLive });
const expanded = ref(false);
const image = computed(() => (props.message.body.screenshot ? screenshotUrl(props.chatId, props.message.body.screenshot) : ""));
// The screenshot whose picture didn't load (the computer's files cleared): the screen says so in its place.
const failedScreen = ref("");
const screenFailed = (src) => { failedScreen.value = src; };
const turn = computed(() => (mine.value ? "Your turn" : `${props.message.body.for.name}'s turn`));
const outcome = computed(() => ({ pending: turn.value, skipped: "Skipped", replaced: "Replaced" })[props.message.body.status] || "Done");
const summary = computed(() => `${outcome.value} · ${props.message.body.task}`);

// Whether Take over is being asked.
const takingOver = ref(false);
function takeOver() {
  if (takingOver.value) return;
  takingOver.value = true;
  emit("take-over", () => { takingOver.value = false; });
}

// The outcome being asked ("skipped" or "done"), or "" while neither is.
const settling = ref("");
function settle(outcome) {
  if (settling.value) return;
  settling.value = outcome;
  emit("settle", outcome, () => { settling.value = ""; });
}
</script>

<template>
  <section v-if="shownLive || expanded" class="mb-handover">
    <div class="mb-handover__body">
      <p class="mb-handover__label"><v-icon icon="$laptop" size="14" /> This chat's computer</p>
      <p class="mb-handover__title">{{ pending ? turn : summary }}</p>
      <p class="mb-handover__task">{{ message.body.task }}, then hand the screen back.</p>
    </div>
    <div class="mb-handover__screen">
      <MercbotVncScreen v-if="shownLive && state === 'awake'" :chat-id="chatId" inline />
      <p v-else-if="image && failedScreen === image" class="mb-handover__failed mb-picture-failed"><v-icon icon="$image" size="24" aria-hidden="true" /><span class="mb-picture-failed__words">This screenshot couldn't load.</span></p>
      <img v-else-if="image" :src="image" alt="" @error="screenFailed(image)">
    </div>
    <div v-if="pending" class="mb-handover__actions">
      <p v-if="!mine" class="mb-handover__waiting">Waiting for {{ message.body.for.name }}</p>
      <template v-else>
        <MercbotPill v-pending="Boolean(settling)" @click="settle('skipped')">{{ settling === "skipped" ? "Skipping…" : "Skip" }}</MercbotPill>
        <MercbotPill v-pending="Boolean(settling)" @click="settle('done')">{{ settling === "done" ? "Handing back…" : "I'm done" }}</MercbotPill>
      </template>
      <MercbotPill v-pending="takingOver" tone="dark" @click="takeOver">{{ takingOver ? "Taking over…" : "Take over" }}</MercbotPill>
    </div>
    <button v-if="!shownLive" type="button" class="mb-handover__collapse" aria-label="Collapse" @click="expanded = false">
      <v-icon icon="$collapse" size="16" />
    </button>
  </section>
  <button v-else type="button" class="mb-handover-row" @click="expanded = true">
    <v-icon icon="$laptop" size="14" />
    <span class="mb-handover-row__label">This chat's computer</span>
    <span class="mb-handover-row__summary">{{ summary }}</span>
    <v-icon icon="$expand" size="16" />
  </button>
</template>

<style scoped>
.mb-handover {
  position: relative;
  max-width: 486px;
  overflow: hidden;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 16px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
}

.mb-handover__body {
  padding: 14px 16px 12px;
}

.mb-handover__label {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-handover__title {
  margin: 6px 0 2px;
  font-size: 15px;
  font-weight: 600;
}

.mb-handover__task {
  margin: 0;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-handover__screen {
  height: 300px;
  background: rgb(var(--v-theme-surface-container-high));
}

/* A screenshot that couldn't load says so, filling the screen's place. */
.mb-handover__failed {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 100%;
  margin: 0;
  padding: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
  text-align: center;
}

.mb-handover__failed .mb-picture-failed__words {
  font-size: 13px;
  line-height: 18px;
}

.mb-handover__screen img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: top;
}

/* Someone else's turn: who it waits for, on the left of Take over. */
.mb-handover__waiting {
  flex: 1;
  align-self: center;
  margin: 0;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-handover__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 16px;
}

.mb-handover__collapse {
  position: absolute;
  top: 10px;
  right: 10px;
  border: 0;
  background: none;
  color: rgb(var(--v-theme-on-surface-variant));
  cursor: pointer;
}

.mb-handover-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  max-width: 486px;
  height: 40px;
  padding: 0 14px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 12px;
  background: rgb(var(--v-theme-surface));
  font: inherit;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface));
  text-align: left;
  cursor: pointer;
}

.mb-handover__collapse:focus-visible,
.mb-handover-row:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-handover-row__label {
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-handover-row__summary {
  flex: 1;
  overflow: hidden;
  color: rgb(var(--v-theme-on-surface-variant));
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
