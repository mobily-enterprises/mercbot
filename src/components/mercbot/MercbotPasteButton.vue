<script setup>
import { computed, ref } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { copiedText } from "@/browser.js";
import { saidByServer } from "./accountApi.js";
import { computerApi } from "./computerApi.js";
import { readPaste } from "./computerPaste.js";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotPill from "./MercbotPill.vue";

// Paste (D-282), for the person in control of a chat's computer: what they copied is read (the browser may ask them
// first) and sent to the server, which puts it into the computer's browser exactly when its page has the focus, and
// posts how many characters in the chat. With another window in front, the live view types it on the computer
// (`type`), after the server's word, with only what the computer's keyboard types. Where the browser won't read the
// clipboard (many phones), or the text needs a word first (too long, or with characters that can't be typed), the
// "Paste into the computer" box opens with it, saying why.
const props = defineProps({
  chatId: { type: String, required: true },
  // The small picture's (D-185): an icon button in its bar, rather than a pill.
  compact: { type: Boolean, default: false },
  disabled: { type: Boolean, default: false },
  // Where the box opens: inside the live view, which a phone shows full screen (D-201), so the box shows there too.
  attach: { type: [Object, Boolean], default: false }
});
const emit = defineEmits(["type"]);

const LEFT_OUT = "Some characters (accented letters, other alphabets, emoji) can only be pasted into the computer's browser: here they'd be left out.";

const box = ref(false);
const text = ref("");
// Why the box is open with its text, or why the server refused it: "" for neither.
const notice = ref("");
// Whether the paste is typed: the server found another window in front of the computer's browser.
const typing = ref(false);
const sending = ref(false);
const plan = computed(() => readPaste(text.value, { typed: typing.value }));
const tone = computed(() => (notice.value === LEFT_OUT ? "warning" : "error"));

/** The box, open with `copied` and what it needs saying. */
function openBox(copied, said = "") {
  text.value = copied;
  notice.value = said;
  box.value = true;
}

/** Paste: what was copied, sent at once when nothing needs saying; else the box. */
async function paste() {
  typing.value = false;
  const copied = await copiedText();
  if (!copied) {
    openBox("");
    return;
  }
  const { tooLong } = readPaste(copied);
  if (tooLong) {
    openBox(copied, tooLong);
    return;
  }
  await send(copied);
}

/**
 * Sends the box's text (or `copied`): to the computer's browser, or, with another window in front, typed once the
 * server has had its word. Typing what needs a word first opens the box with it.
 */
async function send(copied = text.value) {
  const read = readPaste(copied, { typed: typing.value });
  if (sending.value || read.tooLong || !read.characters) return;
  sending.value = true;
  try {
    if (!typing.value) {
      if ((await computerApi.paste(props.chatId, { text: read.text })).inserted) {
        box.value = false;
        return;
      }
      typing.value = true;
      const typed = readPaste(copied, { typed: true });
      if (typed.tooLong || typed.leftOut) {
        openBox(copied, typed.tooLong || LEFT_OUT);
        return;
      }
    }
    const typed = readPaste(copied, { typed: true });
    await computerApi.paste(props.chatId, { text: typed.text, typed: true });
    box.value = false;
    emit("type", typed.text);
  } catch (error) {
    openBox(copied, saidByServer(error, "The paste didn't reach the computer. Try again."));
  } finally {
    sending.value = false;
  }
}

/** The box's text changed: what it needs saying now. */
function edited() {
  notice.value = plan.value.tooLong || (plan.value.leftOut ? LEFT_OUT : "");
}
</script>

<template>
  <button
    v-if="compact"
    type="button"
    class="mb-paste__icon"
    aria-label="Paste into the computer"
    title="Paste"
    :disabled="disabled"
    @click="paste"
  >
    <v-icon icon="$contentPaste" size="18" />
  </button>
  <MercbotPill v-else aria-label="Paste into the computer" :disabled="disabled" @click="paste">Paste</MercbotPill>

  <MercbotDialogFrame :open="box" title="Paste into the computer" form="mb-paste__form" :attach="attach" @close="box = false" @submit="send()">
    <p class="mb-paste__what">
      {{ typing
        ? "Another window is in front of the computer's browser, so the computer types this where its cursor is."
        : "Paste your text here, then send it. It goes where the computer's cursor is." }}
    </p>
    <v-textarea
      v-model="text"
      label="Text to paste"
      variant="outlined"
      rows="5"
      autofocus
      hide-details
      @update:model-value="edited"
    />
    <v-alert v-if="notice" :type="tone" variant="tonal" density="compact" class="mb-paste__notice">{{ notice }}</v-alert>
    <template #actions>
      <MercbotPill @click="box = false">Cancel</MercbotPill>
      <MercbotPill
        tone="dark"
        type="submit"
        v-pending="sending"
        :disabled="Boolean(plan.tooLong) || !plan.characters"
      >
        {{ plan.leftOut ? "Paste the rest" : "Send" }}
      </MercbotPill>
    </template>
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-paste__icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: rgb(var(--v-theme-on-surface-variant));
  cursor: pointer;
}

.mb-paste__icon:hover {
  background: rgba(var(--v-theme-on-surface), 0.1);
}

.mb-paste__icon:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-paste__icon:disabled {
  opacity: 0.38;
  cursor: default;
}

.mb-paste__what {
  margin: 0 0 12px;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-paste__notice {
  margin-top: 12px;
}
</style>
