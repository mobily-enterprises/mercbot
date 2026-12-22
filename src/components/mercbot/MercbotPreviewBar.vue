<script setup>
import { computed, inject, ref, watch } from "vue";
import { errorText } from "../apps/appsApi.js";
import MercbotPill from "./MercbotPill.vue";
import { NO_PREVIEW, PREVIEW_KEY } from "./previewStage.js";

// The bar over a draft's preview on the stage (amazing mode, plan item 26; J3 steps 8 to 10; previewStage.js has the
// rules, useDraftPreview.js keeps it live): "Practice data", an Ask for changes field that sends to the Builder in the
// chat the draft came from, what the Builder is doing and Stop while it works, and Publish, asked once more here
// because publishing is for everyone. Loaded again in place when the Builder saves the draft, one shimmer crosses it.
// Published, it says so, and the home's owners and admins are asked whether it floats as a bubble for everyone. Drawn
// only over the preview's own app; nothing elsewhere, nor in Classic, which gives no preview.
const props = defineProps({
  // The app on the stage.
  slug: { type: String, default: "" }
});
/** The shell's preview. @type {import("./previewStage.js").DraftPreview} */
const host = inject(PREVIEW_KEY, NO_PREVIEW);
const bar = computed(() => host.bar.value);
const preview = computed(() => host.preview.value);

const request = ref("");
const confirming = ref(false);
const publishing = ref(false);
const pin = ref(null);
const pinning = ref(false);
const problem = ref("");
// Each preview starts clean.
watch(() => preview.value?.slug, () => {
  request.value = "";
  confirming.value = false;
  pin.value = null;
  problem.value = "";
});

function ask() {
  if (host.ask(request.value)) request.value = "";
}

async function publish() {
  if (publishing.value) return;
  publishing.value = true;
  problem.value = "";
  try {
    await host.publish(props.slug, preview.value.chatId);
    confirming.value = false;
    pin.value = await host.pinAsked(props.slug);
  } catch (error) {
    problem.value = errorText(error, "Publishing didn't work.");
  } finally {
    publishing.value = false;
  }
}

async function keepIt() {
  pinning.value = true;
  problem.value = "";
  try {
    await host.keepAsBubble(pin.value);
    pin.value = null;
  } catch (error) {
    problem.value = errorText(error, "It couldn't be kept as a bubble. Try again.");
  } finally {
    pinning.value = false;
  }
}
</script>

<template>
  <section v-if="bar.show && preview" class="mb-preview" :aria-label="`Preview of ${preview.name}`" data-testid="preview-bar">
    <div class="mb-preview__line">
      <span class="mb-preview__tag">{{ bar.line }}</span>
      <span class="mb-preview__status" role="status">{{ bar.working ? bar.status : host.refreshed.value ? "Showing the newest draft" : "" }}</span>
      <MercbotPill v-if="bar.canStop" data-testid="preview-stop" @click="host.stop()">Stop</MercbotPill>
      <MercbotPill v-if="bar.canPublish && !confirming" tone="dark" data-testid="preview-publish" @click="confirming = true">Publish</MercbotPill>
    </div>
    <div v-if="confirming && bar.canPublish" class="mb-preview__line" role="group" aria-label="Publish">
      <span class="mb-preview__ask-line">Publish {{ preview.name }} for everyone in this home?</span>
      <MercbotPill tone="dark" :disabled="publishing" data-testid="preview-publish-confirm" @click="publish">{{ publishing ? "Publishing…" : "Publish" }}</MercbotPill>
      <MercbotPill :disabled="publishing" @click="confirming = false">Not yet</MercbotPill>
    </div>
    <form v-if="bar.canAsk" class="mb-preview__ask" @submit.prevent="ask">
      <v-text-field
        v-model="request"
        label="Ask for changes"
        placeholder="For example: make overdue orders red"
        maxlength="2000"
        variant="outlined"
        density="compact"
        hide-details
        data-testid="preview-ask"
      />
      <MercbotPill type="submit" :disabled="!request.trim()">Ask</MercbotPill>
    </form>
    <p v-else-if="bar.elsewhere" class="mb-preview__note">To ask for changes, go back to the chat it was made in.</p>
    <div v-if="pin" class="mb-preview__line" role="group" aria-label="Keep it as a bubble">
      <span class="mb-preview__ask-line">Keep it as a bubble for everyone?</span>
      <MercbotPill :disabled="pinning" @click="keepIt">Yes</MercbotPill>
      <MercbotPill @click="pin = null">Not now</MercbotPill>
    </div>
    <p v-if="problem" class="mb-preview__note mb-preview__note--problem" role="alert">{{ problem }}</p>
  </section>
  <!-- The draft loaded again in place: one sweep across it. -->
  <div v-if="bar.show && host.refreshed.value" :key="host.refreshed.value" class="mb-preview__shimmer" aria-hidden="true" />
</template>

<style scoped>
.mb-preview {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid rgb(var(--v-theme-outline-variant));
  background: rgb(var(--v-theme-surface-container-low));
}

.mb-preview__line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.mb-preview__tag {
  padding: 2px 10px;
  border-radius: 12px;
  background: rgb(var(--v-theme-tertiary-container));
  color: rgb(var(--v-theme-on-tertiary-container));
  font-size: 13px;
  font-weight: 600;
  line-height: 20px;
}

.mb-preview__status {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 13px;
  line-height: 18px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-preview__ask-line {
  flex: 1;
  min-width: 0;
  font-size: 14px;
  line-height: 20px;
}

.mb-preview__ask {
  display: flex;
  align-items: center;
  gap: 8px;
}

.mb-preview__note {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 13px;
  line-height: 18px;
}

.mb-preview__note--problem {
  color: rgb(var(--v-theme-error));
}

/* One sweep of light across the preview as it shows the newest draft. */
.mb-preview__shimmer {
  position: absolute;
  inset: 0;
  z-index: 1;
  overflow: hidden;
  pointer-events: none;
}

.mb-preview__shimmer::after {
  content: "";
  position: absolute;
  inset: 0;
  background: linear-gradient(100deg, transparent 30%, rgba(var(--v-theme-surface), 0.55) 50%, transparent 70%);
  opacity: 0;
  translate: -100% 0;
  animation: mb-preview-shimmer 900ms cubic-bezier(0.4, 0, 0.2, 1) 1;
}

@keyframes mb-preview-shimmer {
  0% { translate: -100% 0; opacity: 1; }
  100% { translate: 100% 0; opacity: 1; }
}

@keyframes mb-preview-fade {
  0% { opacity: 0.5; }
  100% { opacity: 0; }
}

@media (prefers-reduced-motion: reduce) {
  .mb-preview__shimmer::after {
    translate: 0 0;
    background: rgba(var(--v-theme-surface), 0.55);
    animation: mb-preview-fade 120ms linear 1;
  }
}
</style>
