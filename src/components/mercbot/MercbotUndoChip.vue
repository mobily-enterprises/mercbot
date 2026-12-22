<script setup>
import { inject, ref } from "vue";
import { saidByServer } from "./accountApi.js";
import { FOLDER_IN_USE, undoBotChange } from "./botUndo.js";
import { MERCBOT_CHAT_KEY } from "./shellChat.js";
import { NO_PREFERENCE_LINES, PREFERENCE_LINES_KEY } from "./preferencesFromLine.js";

// The Undo on a bot's line for a change it made at once (botUndo.js): pressed, the change goes back through Classic's
// routes, the chat's new state goes into the page's list, and the chip says it's undone. A refusal is said in the
// server's words, as a command's is, and the chip stays to try again. A preference change's Undo (`op` "preferences")
// puts back what the page had (preferencesFromLine.js); one already put back (`done`) says so from the start.
const props = defineProps({
  undo: { type: Object, required: true }
});
/** @type {import("./shellChat.js").ShellChat} */
const shell = inject(MERCBOT_CHAT_KEY);
/** @type {import("./preferencesFromLine.js").PreferenceLines} */
const preferences = inject(PREFERENCE_LINES_KEY, NO_PREFERENCE_LINES);
const state = ref(props.undo.done ? "done" : "ready");

async function press() {
  if (state.value !== "ready") return;
  state.value = "working";
  try {
    const result = await undoBotChange(props.undo, { preferences });
    if (result?.chat) shell.updateChat(result.chat);
    state.value = "done";
  } catch (error) {
    state.value = "ready";
    const words = error?.folderInUse ? FOLDER_IN_USE : saidByServer(error, "") || "That didn't work. Try again.";
    shell.reportFailure(words, error);
  }
}
</script>

<template>
  <span v-if="state === 'done'" class="mb-timeline__event-link">Undone</span>
  <button v-else type="button" class="mb-timeline__event-link" :disabled="state === 'working'" @click="press">Undo</button>
</template>
