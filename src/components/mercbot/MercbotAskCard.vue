<script setup>
import { computed, ref } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import extensions from "./extensions.js";
import MercbotPill from "./MercbotPill.vue";
import { saidByServer } from "./accountApi.js";

// What refused work needs one person to do first (D-281): a choice card of purpose "ask", its title, body and one
// button. Only the person it's for presses it: the page's extension hook (extensions.js answerAsk) does what it names,
// then the card is answered as any card is, which says it's done and lets the bot try again. Everyone else reads who can.
const props = defineProps({
  message: { type: Object, required: true },
  // The person looking.
  me: { type: String, default: "" }
});
const emit = defineEmits(["answer"]);

const body = computed(() => props.message.body);
const done = computed(() => Boolean(body.value.chosen));
const forMe = computed(() => String(body.value.for?.id ?? "") === props.me);
const canAnswer = computed(() => !done.value && forMe.value && !body.value.inactive);
const onlyWho = computed(() => (done.value || forMe.value ? "" : `Only ${body.value.for?.name || "the person it's for"} can do this.`));
const busy = ref(false);
const failed = ref("");

// A copy's extensions without the hook answer the card at once.
const NO_HOOK = async () => {};

async function act() {
  if (busy.value || !canAnswer.value) return;
  busy.value = true;
  failed.value = "";
  try {
    await (extensions.answerAsk ?? NO_HOOK)({ code: body.value.ask?.code ?? "" });
  } catch (error) {
    failed.value = saidByServer(error, "That didn't go through. Try again.");
    return;
  } finally {
    busy.value = false;
  }
  emit("answer", { message: props.message, selected: [body.value.options[0]] });
}
</script>

<template>
  <section class="mb-card mb-choice mb-ask" :class="{ 'mb-choice--answered': done }" :aria-label="body.question">
    <p class="mb-choice__question">{{ body.question }}</p>
    <p v-if="body.subline" class="mb-choice__subline">{{ body.subline }}</p>
    <p v-if="done" class="mb-ask__done"><v-icon icon="$check" size="16" />Done</p>
    <p v-else-if="onlyWho" class="mb-choice__subline">{{ onlyWho }}</p>
    <div v-else-if="canAnswer" class="mb-ask__action">
      <MercbotPill v-pending="busy" tone="dark" @click="act">{{ body.options[0] }}</MercbotPill>
      <p v-if="failed" class="mb-ask__failed" role="alert">{{ failed }}</p>
    </div>
  </section>
</template>

<style scoped>
.mb-ask__done {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin: 8px 0 0;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-ask__action {
  margin-top: 12px;
}

.mb-ask__failed {
  margin: 8px 0 0;
  font-size: 13px;
  color: rgb(var(--v-theme-error));
}
</style>
