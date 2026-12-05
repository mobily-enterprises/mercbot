<script setup>
import { computed, nextTick, ref, watch } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import MercbotConfirmDialog from "./MercbotConfirmDialog.vue";
import MercbotIconButton from "./MercbotIconButton.vue";
import MercbotPill from "./MercbotPill.vue";
import { pieceLine, pieceProgress, useBotKnowledge } from "./useBotKnowledge.js";
import { useReturnFocus } from "./useReturnFocus.js";
import { usePhone } from "./usePhone.js";

// A bot's Knowledge (D-107), on its card's Details under its Instructions: what it knows, in every chat it's in. One
// sentence, then each piece of text or file with its size and whether it's always in mind or searched first (a book
// is read and got ready in the background, with its progress, and says what to do when it fails), a summary of what
// it adds to each message, and Add text and Add file for its maker and the home's owners and admins. A piece opens in
// an editor the size of the app's other dialogs, which fills the screen on a phone. Closing the editor over text typed
// and not yet added, or changes not yet saved, asks first (`discarding`): only Discard lets them go.
const props = defineProps({
  bot: { type: Object, required: true },
  tab: { type: String, required: true }
});
const emit = defineEmits(["failure"]);

const phone = usePhone();
const { known, loadFailed, pieces, summary, adding, editor, removing, load, openNew, openPiece, saveEditor, addFiles, confirmRemove, retry } =
  useBotKnowledge({
    bot: () => props.bot,
    tab: computed(() => props.tab),
    onFailure: (error) => emit("failure", error)
  });

const canChange = computed(() => Boolean(known.value?.canChange));
const fileInput = ref(null);
const titleField = ref(null);
const textField = ref(null);
// Files Mercbot reads text from (the office apps' and plain text), as the file picker offers them.
const READABLE = ".pdf,.docx,.doc,.odt,.rtf,.html,.htm,.xlsx,.xls,.xlsm,.ods,.pptx,.txt,.md,.csv,.tsv,.json,.xml";

const editorOpen = computed({
  get: () => Boolean(editor.value),
  set: (value) => {
    if (value || !editor.value || editor.value.saving) return;
    if (canChange.value && editorTyped.value) discarding.value = true;
    else editor.value = null;
  }
});
const discarding = ref(false);
function discard() {
  discarding.value = false;
  editor.value = null;
}
useReturnFocus(editorOpen);
const editorChars = computed(() => [...(editor.value?.text || "")].length);
const editorTitle = computed(() => (editor.value?.id ? editor.value.title || "Knowledge" : `Add text to ${props.bot.name}'s knowledge`));
// The opened piece's name as it was, so a renamed one counts as changed.
const editorTitleWas = ref("");
const editorChanged = computed(() => Boolean(editor.value) && (!editor.value.id || editor.value.text !== editor.value.original || editor.value.title !== editorTitleWas.value));
// What closing would lose: a new piece's name or text typed, or an opened piece's changes.
const editorTyped = computed(() => Boolean(editor.value) && (editor.value.id ? editorChanged.value : Boolean(editor.value.title.trim() || editor.value.text.trim())));
const inMindLimit = computed(() => (known.value?.limits.inMind || 40000).toLocaleString());
const removeOpen = computed({ get: () => Boolean(removing.value), set: (value) => { if (!value) removing.value = null; } });

watch(() => editor.value?.id ?? (editor.value ? "new" : null), async (opened) => {
  if (!opened) return;
  editorTitleWas.value = editor.value.title;
  await nextTick();
  (editor.value?.id ? textField.value : titleField.value)?.focus();
}, { immediate: true });

function chooseFiles(event) {
  const chosen = [...(event.target.files || [])];
  event.target.value = "";
  if (chosen.length) addFiles(chosen);
}
</script>

<template>
  <section class="mb-knowledge" aria-labelledby="mb-knowledge-title">
    <p id="mb-knowledge-title" class="mb-knowledge__label">Knowledge</p>
    <v-skeleton-loader v-if="!known && !loadFailed" type="list-item-two-line" class="mb-knowledge__skeleton" aria-busy="true" aria-label="Loading knowledge" />
    <p v-else-if="loadFailed" class="mb-knowledge__sentence" role="alert">
      What {{ bot.name }} knows couldn't be loaded.
      <button type="button" class="mb-knowledge__link" @click="load">Try again</button>
    </p>
    <template v-else>
      <p v-if="!pieces.length" class="mb-knowledge__sentence">{{ canChange ? "Nothing yet. Add a price list, a manual or a book." : "Nothing yet." }}</p>

      <ul v-if="pieces.length" class="mb-knowledge__list" aria-label="What it knows">
        <li v-for="piece in pieces" :key="piece.id" class="mb-knowledge__piece" :data-knowledge="piece.title">
          <button type="button" class="mb-knowledge__open" :disabled="piece.state === 'reading'" @click="openPiece(piece)">
            <v-icon :icon="piece.kind === 'file' ? '$description' : '$article'" size="18" class="mb-knowledge__icon" />
            <span class="mb-knowledge__text">
              <span class="mb-knowledge__title">{{ piece.title }}</span>
              <span class="mb-knowledge__line" :class="{ 'mb-knowledge__problem': piece.state === 'failed' }">{{ pieceLine(piece) }}</span>
            </span>
          </button>
          <MercbotIconButton
            v-if="canChange"
            icon="$delete"
            :label="`Remove ${piece.title}`"
            size="x-small"
            :icon-size="16"
            @click="removing = piece"
          />
          <v-progress-linear
            v-if="pieceProgress(piece).shown"
            class="mb-knowledge__progress"
            :model-value="pieceProgress(piece).value ?? 0"
            :indeterminate="pieceProgress(piece).value === null"
            color="primary"
            bg-color="surface-container-highest"
            height="3"
            rounded
            :aria-label="`${piece.title}: ${pieceLine(piece)}`"
          />
          <div v-if="piece.state === 'failed' && canChange" class="mb-knowledge__retry">
            <MercbotPill @click="retry(piece)"><v-icon icon="$refresh" size="16" /> Try again</MercbotPill>
          </div>
        </li>
      </ul>

      <div v-if="summary" class="mb-knowledge__summary">
        <p v-if="summary.inMind">{{ summary.inMind }}</p>
        <p v-if="summary.searched">{{ summary.searched }}</p>
        <p v-if="summary.cost">{{ summary.cost }}</p>
      </div>

      <div v-if="canChange" class="mb-knowledge__actions">
        <MercbotPill :disabled="Boolean(adding)" @click="openNew"><v-icon icon="$add" size="16" /> Add text</MercbotPill>
        <MercbotPill v-pending="Boolean(adding)" @click="fileInput?.click()">
          <v-icon icon="$upload" size="16" /> {{ adding ? "Adding…" : "Add file" }}
        </MercbotPill>
        <!-- eslint-disable-next-line vue/no-restricted-syntax -- a file picker: the browser's own chooser, opened by Add file -->
        <input ref="fileInput" type="file" class="mb-knowledge__file" :accept="READABLE" multiple aria-label="Add file" @change="chooseFiles">
      </div>
      <p v-else class="mb-knowledge__note">Only the person who made {{ bot.name }} and the home's owners and admins change what it knows.</p>
    </template>

    <v-dialog v-model="editorOpen" width="auto" :fullscreen="phone" :persistent="Boolean(editor?.saving)">
      <div v-if="editor" class="mb-kedit" :class="{ 'mb-kedit--phone': phone }" role="dialog" aria-labelledby="mb-kedit-title">
        <div class="mb-kedit__head">
          <button v-if="phone" type="button" class="mb-kedit__close" aria-label="Close" :disabled="editor.saving" @click="editorOpen = false">
            <v-icon icon="$close" size="18" />
          </button>
          <h2 id="mb-kedit-title" class="mb-kedit__title">{{ editorTitle }}</h2>
          <button v-if="!phone" type="button" class="mb-kedit__close" aria-label="Close" :disabled="editor.saving" @click="editorOpen = false">
            <v-icon icon="$close" size="14" />
          </button>
        </div>
        <div class="mb-kedit__body">
          <label for="mb-kedit-name" class="mb-kedit__label">Name</label>
          <v-text-field
            id="mb-kedit-name"
            ref="titleField"
            v-model="editor.title"
            class="mb-kedit__input"
            maxlength="80"
            :placeholder="editor.id ? '' : 'Such as Price list or Staff handbook'"
            :disabled="!canChange || editor.saving"
            variant="outlined" density="comfortable" hide-details="auto"
          />
          <label for="mb-kedit-text" class="mb-kedit__label mb-kedit__label--text">{{ editor.kind === "file" ? "Its text, read from the file" : "Text" }}</label>
          <v-skeleton-loader v-if="editor.loading" type="paragraph" class="mb-knowledge__skeleton mb-kedit__loading" aria-busy="true" aria-label="Loading the text" />
          <v-textarea
            v-else
            id="mb-kedit-text"
            ref="textField"
            v-model="editor.text"
            class="mb-kedit__input mb-kedit__text"
            :readonly="editor.kind === 'file' || !canChange"
            :disabled="editor.saving"
            placeholder="Paste or type what it should know: a price list, opening hours, a manual, a whole book."
            rows="8" variant="outlined" density="comfortable" hide-details="auto"
          />
          <p class="mb-kedit__hint">
            <template v-if="editor.kind === 'file'">From {{ editor.filePath }}. To change it, add the changed file.</template>
            <template v-else>
              {{ editorChars.toLocaleString() }} characters. Up to {{ inMindLimit }} in all are always in mind; longer text is searched first.
            </template>
          </p>
        </div>
        <div class="mb-kedit__foot">
          <p v-if="editor.problem" class="mb-kedit__problem" role="alert">{{ editor.problem }}</p>
          <MercbotPill :disabled="editor.saving" @click="editorOpen = false">{{ canChange ? "Cancel" : "Close" }}</MercbotPill>
          <MercbotPill
            v-if="canChange"
            v-pending="editor.saving"
            tone="dark"
            :disabled="editor.loading || !editorChanged || (editor.kind === 'text' && !editor.text.trim())"
            @click="saveEditor"
          >
            {{ editor.saving ? "Saving…" : editor.id ? "Save" : "Add" }}
          </MercbotPill>
        </div>
      </div>
    </v-dialog>

    <MercbotConfirmDialog
      v-model="discarding"
      :title="editor?.id ? 'Discard your changes?' : 'Discard this text?'"
      :text="editor?.id ? `Your changes to ${editor.title || 'this piece'} aren't saved.` : `It isn't added to ${bot.name}'s knowledge.`"
      confirm-label="Discard"
      @confirm="discard"
    />
    <MercbotConfirmDialog
      v-model="removeOpen"
      :title="`Remove ${removing?.title || ''}?`"
      :text="removing?.kind === 'file' ? `${bot.name} will no longer know it. The file stays in its Files.` : `${bot.name} will no longer know it.`"
      confirm-label="Remove"
      @confirm="confirmRemove"
    />
  </section>
</template>

<style scoped src="./MercbotKnowledgeSection.css"></style>
