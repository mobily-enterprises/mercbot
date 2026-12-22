<script setup>
import { computed, inject } from "vue";
import MercbotOpenChip from "./MercbotOpenChip.vue";
import MercbotUndoChip from "./MercbotUndoChip.vue";
import { openChipOf } from "./openTarget.js";
import { undoShownTo } from "./botUndo.js";
import { NO_PREFERENCE_LINES, PREFERENCE_LINES_KEY } from "./preferencesFromLine.js";

// The chips at the end of a bot's line in the timeline (MercbotTimeline.vue): Undo for a change a bot made at once when
// asked (roomTools.js; a personal change's to that person alone, botUndo.js undoShownTo), or for a preference change Mercbot made that this page applied, on the page of the person who
// asked (preferencesFromLine.js); and Open when Mercbot took the person somewhere or opened a card for them (go_to,
// show_card; openTarget.js), for them alone.
const props = defineProps({
  message: { type: Object, required: true },
  me: { type: String, default: "" }
});
/** @type {import("./preferencesFromLine.js").PreferenceLines} */
const preferenceLines = inject(PREFERENCE_LINES_KEY, NO_PREFERENCE_LINES);
const open = computed(() => openChipOf(props.message, props.me));
const undo = computed(() => undoShownTo(props.message, props.me));
</script>

<template>
  <MercbotUndoChip v-if="undo" :undo="undo" />
  <MercbotUndoChip
    v-else-if="!message.body.undo && message.body.preferences && preferenceLines.applied(message.id)"
    :undo="{ op: 'preferences', lineId: String(message.id), done: preferenceLines.undone(message.id) }"
  />
  <MercbotOpenChip v-if="open" :open="open" />
</template>
