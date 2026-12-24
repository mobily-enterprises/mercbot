<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { appFetch } from "@jskit-ai/http-runtime/client";
import { serverUrl } from "@/components/mercbot/serverUrl.js";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { PAPER } from "@/theme/palettes.js";
import { EDITABLE, fileKind, fileUrl, formatSize, openOnComputer, previewUrl } from "./filesApi.js";
import { useEscapeToClose } from "./useEscapeToClose.js";
import { useViewerFocus } from "./useViewerFocus.js";
import { renderRichText } from "./richText.js";
import { saidByServer } from "./accountApi.js";
import MercbotIconButton from "./MercbotIconButton.vue";
import MercbotPill from "./MercbotPill.vue";

// A file the bot saved, shown large (D-20): an .xlsx or .csv as a table per sheet, with its sheets as tabs; Markdown
// formatted, tables included, with Source to read it as written; documents, other spreadsheets, slides and PDFs as
// pictures of their pages; pictures and text as they are, and a sound in a player. Anything else offers the download instead. A file is in a chat's
// folder, a bot's or the home's (D-112 R6): `chatId` and `botId` name where, and neither is the home's own folder (its
// Files page). Given another file while open, it shows that one.
const props = defineProps({
  // The bot whose folder it's reached through, or null.
  botId: { type: String, default: null },
  // The chat whose folder it's in, or null.
  chatId: { type: String, default: null },
  file: { type: Object, required: true }
});
const emit = defineEmits(["close", "opened"]);

const preview = ref(null);
const problem = ref("");
const loading = ref(true);
// Edit on computer opens it on the chat's computer (D-197), which reaches the chat's folder and the home's, not a
// bot's own: a file seen outside a chat, or in a bot's folder, isn't offered it.
const editable = computed(() => Boolean(props.chatId) && !String(props.file.path).startsWith("/files/bot/") &&
  EDITABLE.has(props.file.name.split(".").pop().toLowerCase()));
const opening = ref(false);
// Why Edit on computer didn't work, said beside it; the file stays shown. When the computer or its app failed, or
// nothing answered, its button says Try again (`editAgain`); a refusal (the person in control, a file that's gone) stays
// as it is.
const editProblem = ref("");
const editAgain = ref(false);
// Its download's address: "" inside a phone app until its signed link comes (serverAddress.js), when Download isn't
// offered, never as a link to "".
const download = computed(() => fileUrl(props.botId, props.file.path, { chat: props.chatId }));

// Edit it in its app on the chat's computer; the live view takes over from here.
async function edit() {
  if (opening.value) return;
  opening.value = true;
  editProblem.value = "";
  editAgain.value = false;
  try {
    await openOnComputer(props.chatId, props.file.path);
    emit("opened", { chatId: props.chatId });
  } catch (error) {
    editProblem.value = saidByServer(error, "The computer couldn't open it.");
    const status = Number(error?.status) || 0;
    editAgain.value = status < 400 || status >= 500;
  } finally {
    opening.value = false;
  }
}

// Its kind and size, as a file's card says them ("ZIP · 2 KB").
const meta = computed(() => [fileKind(props.file.name).label, formatSize(props.file.size)].filter(Boolean).join(" · "));

// Markdown shows formatted unless the person asks for its source.
const markdown = computed(() => /\.(?:md|markdown)$/iu.test(props.file.name));
const source = ref(false);
// Task items ("- [x] Done") show as ticked or empty boxes, read-only here.
const rendered = computed(() => (markdown.value && preview.value?.kind === "text"
  ? renderRichText(preview.value.text).replace(/<li>\[( |x|X)\] /gu, (_item, mark) =>
    `<li class="mb-viewer__task"><input type="checkbox" disabled${mark.trim() ? " checked" : ""} aria-label="${mark.trim() ? "Done" : "Not done"}"> `)
  : ""));
// The sheet shown, of a spreadsheet's sheets.
const sheetIndex = ref(0);
const sheet = computed(() => preview.value?.sheets?.[sheetIndex.value] || null);
const columnName = (index) => {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
};

// The file's preview; only the latest read's answer shows, so a file given meanwhile never shows the one before. One
// that can't be shown says why: the server's own sentence when it refused with one (a kind it has no preview for), else
// plain words and why (the shared rule: Mercbot's side, with the answer's reference, or no answer), never a failure the
// server kept to itself ("Internal server error."). When nothing answered or the server failed on its side, Try again
// reads it again (`again`); a refusal stays as it is.
const UNREACHABLE = "This file can't be shown right now.";
const again = ref(false);
let reading = 0;
async function load() {
  const read = ++reading;
  preview.value = null;
  problem.value = "";
  again.value = false;
  editProblem.value = "";
  editAgain.value = false;
  loading.value = true;
  source.value = false;
  sheetIndex.value = 0;
  try {
    const response = await appFetch(serverUrl(previewUrl(props.botId, props.file.path, props.chatId)), { credentials: "include" });
    const body = response.ok ? await response.json() : await response.json().catch(() => ({}));
    if (read !== reading) return;
    if (response.ok) {
      preview.value = body;
      return;
    }
    const failedThere = response.status >= 500;
    problem.value = saidByServer({ status: response.status, code: body.code, message: body.error, details: body.details }, failedThere ? UNREACHABLE : "This file can't be shown.");
    again.value = failedThere;
  } catch (error) {
    if (read !== reading) return;
    // The browser's fetch fails with a TypeError when nothing answered.
    problem.value = saidByServer(error instanceof TypeError ? { status: 0 } : error, UNREACHABLE);
    again.value = true;
  } finally {
    if (read === reading) loading.value = false;
  }
}

const root = ref(null);
useEscapeToClose(() => emit("close"));
useViewerFocus(root);
onMounted(load);
watch(() => [props.botId, props.chatId, props.file.path], load);
</script>

<template>
  <v-theme-provider ref="root" theme="dark" with-background class="mb-viewer" role="dialog" aria-modal="true" :aria-label="file.name" @click.self="emit('close')">
    <div class="mb-viewer__bar">
      <v-icon :icon="fileKind(file.name).icon" size="20" />
      <span class="mb-viewer__name">{{ file.name }}</span>
      <div v-if="rendered" class="mb-viewer__switch" role="group" aria-label="Show">
        <button type="button" :aria-pressed="!source" @click="source = false">Formatted</button>
        <button type="button" :aria-pressed="source" @click="source = true">Source</button>
      </div>
      <span v-if="editProblem" class="mb-viewer__edit-problem" role="alert">{{ editProblem }}</span>
      <MercbotPill v-if="editable" v-pending="opening" tone="dark" @click="edit">
        <v-icon icon="$screenshotMonitor" size="16" />{{ opening ? "Opening…" : editAgain ? "Try again" : "Edit on computer" }}
      </MercbotPill>
      <MercbotIconButton v-if="download" icon="$download" label="Download" tone="secondary" size="small" :icon-size="18" :href="download" :download="file.name" />
      <MercbotIconButton icon="$close" label="Close" tone="secondary" size="small" :icon-size="18" @click="emit('close')" />
    </div>
    <div class="mb-viewer__body" @click.self="emit('close')">
      <v-progress-circular v-if="loading" indeterminate size="32" width="3" />
      <div v-else-if="problem" class="mb-viewer__problem">
        <p>{{ problem }}</p>
        <!-- What the file is, when it can't be shown: its kind and size (D-114, 2026-12-07). -->
        <p v-if="meta" class="mb-viewer__meta">{{ meta }}</p>
        <MercbotPill v-if="again" @click="load">Try again</MercbotPill>
        <MercbotPill v-if="download" tone="dark" :href="download" :download="file.name">Download {{ file.name }}</MercbotPill>
      </div>
      <img v-else-if="preview.kind === 'image'" class="mb-viewer__picture" :src="fileUrl(botId, file.path, { download: false, chat: chatId })" :alt="file.name">
      <audio v-else-if="preview.kind === 'sound'" class="mb-viewer__sound" controls :src="fileUrl(botId, file.path, { download: false, chat: chatId })" :aria-label="file.name" />
      <div v-else-if="preview.kind === 'sheet'" class="mb-viewer__sheet">
        <div v-if="preview.sheets.length > 1" class="mb-viewer__tabs" role="tablist" aria-label="Sheets">
          <button
            v-for="(entry, index) in preview.sheets"
            :key="index"
            type="button"
            role="tab"
            :aria-selected="index === sheetIndex"
            @click="sheetIndex = index"
          >
            {{ entry.name }}
          </button>
        </div>
        <v-theme-provider theme="light" with-background class="mb-viewer__grid">
          <p v-if="!sheet.rows.length" class="mb-viewer__empty">This sheet is empty.</p>
          <table v-else>
            <thead>
              <tr>
                <th class="mb-viewer__corner" scope="col" />
                <th v-for="(_cell, index) in sheet.rows[0]" :key="index" class="mb-viewer__letter" scope="col">{{ columnName(index) }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, rowIndex) in sheet.rows" :key="rowIndex" :class="{ 'mb-viewer__header-row': rowIndex === 0 }">
                <th class="mb-viewer__number" scope="row">{{ rowIndex + 1 }}</th>
                <td v-for="(cell, index) in row" :key="index" :class="{ 'mb-viewer__number-cell': /^-?[\d.,]+%?$/u.test(cell) }">{{ cell }}</td>
              </tr>
            </tbody>
          </table>
        </v-theme-provider>
        <p v-if="sheet.more || preview.more" class="mb-viewer__more">Download the file to see the rest.</p>
      </div>
      <!-- eslint-disable-next-line vue/no-v-html -- markdown-it escapes raw HTML (html: false) -->
      <v-theme-provider v-else-if="rendered && !source" theme="light" with-background tag="article" class="mb-viewer__doc"><div class="mb-rich" v-html="rendered" /></v-theme-provider>
      <v-theme-provider v-else-if="preview.kind === 'text'" theme="light" with-background tag="pre" class="mb-viewer__text">{{ preview.text }}</v-theme-provider>
      <div v-else class="mb-viewer__pages">
        <img v-for="(page, index) in preview.pages" :key="index" class="mb-viewer__page" :style="{ background: PAPER }" :src="page" :alt="`Page ${index + 1}`">
        <p v-if="preview.more" class="mb-viewer__more">Download the file to see the rest.</p>
      </div>
    </div>
  </v-theme-provider>
</template>

<style scoped>
.mb-viewer {
  position: fixed;
  inset: 0;
  z-index: 2500;
  display: flex;
  flex-direction: column;
  background: rgba(var(--v-theme-scrim), 0.85);
}

.mb-viewer__bar {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 56px;
  margin-bottom: 12px;
  padding: 0 16px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
}

.mb-viewer__name {
  flex: 1;
  overflow: hidden;
  font-size: 14px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-viewer__edit-problem {
  max-width: 40%;
  color: rgb(var(--v-theme-error));
  font-size: 12px;
  line-height: 16px;
}

.mb-viewer__body {
  display: flex;
  flex: 1;
  align-items: flex-start;
  justify-content: center;
  min-height: 0;
  padding: 0 48px 32px;
}

.mb-viewer__switch {
  display: inline-flex;
  padding: 2px;
  border-radius: 16px;
  background: rgba(var(--v-theme-on-surface), 0.1);
}

.mb-viewer__switch button {
  height: 28px;
  padding: 0 12px;
  border: 0;
  border-radius: 14px;
  background: transparent;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 13px;
  cursor: pointer;
}

.mb-viewer__switch button[aria-pressed="true"] {
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  font-weight: 600;
}

.mb-viewer__switch button:focus-visible,
.mb-viewer__tabs button:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-viewer__sheet {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 1200px;
  height: 100%;
  min-height: 0;
}

.mb-viewer__tabs {
  display: flex;
  gap: 4px;
  overflow-x: auto;
  margin-bottom: 8px;
}

.mb-viewer__tabs button {
  flex: none;
  height: 32px;
  padding: 0 14px;
  border: 0;
  border-radius: 16px;
  background: rgba(var(--v-theme-on-surface), 0.12);
  color: rgb(var(--v-theme-on-surface));
  font-size: 13px;
  cursor: pointer;
}

.mb-viewer__tabs button[aria-selected="true"] {
  background: rgb(var(--v-theme-inverse-surface));
  color: rgb(var(--v-theme-inverse-on-surface));
  font-weight: 600;
}

/* As big as the sheet, scrolling once it's bigger than the screen. */
.mb-viewer__grid {
  flex: 0 1 auto;
  align-self: flex-start;
  max-width: 100%;
  min-height: 0;
  overflow: auto;
  border-radius: 12px;
}

.mb-viewer__grid table {
  border-collapse: separate;
  border-spacing: 0;
  font-size: 13px;
  line-height: 18px;
}

.mb-viewer__grid th,
.mb-viewer__grid td {
  max-width: 360px;
  padding: 6px 10px;
  border-right: 1px solid rgb(var(--v-theme-outline-variant));
  border-bottom: 1px solid rgb(var(--v-theme-outline-variant));
  text-align: left;
  vertical-align: top;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.mb-viewer__grid td {
  min-width: 80px;
}

/* The letters across the top and the row numbers down the side stay in view while it scrolls. */
.mb-viewer__grid thead th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: rgb(var(--v-theme-surface-container));
  color: rgb(var(--v-theme-on-surface-variant));
  font-weight: 600;
  text-align: center;
}

.mb-viewer__grid tbody th {
  position: sticky;
  left: 0;
  background: rgb(var(--v-theme-surface-container));
  color: rgb(var(--v-theme-on-surface-variant));
  font-weight: 400;
  text-align: right;
}

.mb-viewer__grid thead .mb-viewer__corner {
  left: 0;
  z-index: 2;
}

.mb-viewer__header-row td {
  background: rgb(var(--v-theme-surface-container-low));
  font-weight: 600;
}

.mb-viewer__grid .mb-viewer__number-cell {
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.mb-viewer__empty {
  margin: 0;
  padding: 24px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-viewer__doc {
  width: 100%;
  max-width: 820px;
  height: 100%;
  overflow-y: auto;
  padding: 40px 48px;
  border-radius: 12px;
  color: rgb(var(--v-theme-on-surface));
  font-size: 15px;
  line-height: 24px;
}

.mb-viewer__doc :deep(h1) {
  margin: 0 0 16px;
  font-size: 22px;
  font-weight: 600;
  line-height: 28px;
}

.mb-viewer__doc :deep(h2) {
  margin: 28px 0 10px;
  font-size: 18px;
  font-weight: 600;
  line-height: 24px;
}

.mb-viewer__doc :deep(h3),
.mb-viewer__doc :deep(h4) {
  margin: 20px 0 8px;
  font-size: 15px;
  font-weight: 600;
  line-height: 22px;
}

.mb-viewer__doc :deep(p),
.mb-viewer__doc :deep(ul),
.mb-viewer__doc :deep(ol) {
  margin: 0 0 12px;
}

.mb-viewer__doc :deep(table) {
  display: block;
  max-width: 100%;
  overflow-x: auto;
  margin: 8px 0 20px;
  border-collapse: collapse;
  font-size: 14px;
}

.mb-viewer__doc :deep(th),
.mb-viewer__doc :deep(td) {
  padding: 8px 12px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  text-align: left;
  vertical-align: top;
}

.mb-viewer__doc :deep(th) {
  background: rgb(var(--v-theme-surface-container));
  font-weight: 600;
}

.mb-viewer__doc :deep(tr:nth-child(even) td) {
  background: rgb(var(--v-theme-surface-container-lowest));
}

.mb-viewer__doc :deep(.mb-viewer__task) {
  list-style: none;
  margin-left: -18px;
}

.mb-viewer__doc :deep(.mb-viewer__task input) {
  margin-right: 8px;
  vertical-align: -2px;
  accent-color: rgb(var(--v-theme-link));
}

.mb-viewer__doc :deep(blockquote) {
  margin: 0 0 12px;
  padding: 4px 16px;
  border-left: 3px solid rgb(var(--v-theme-outline-variant));
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-viewer__doc :deep(hr) {
  margin: 24px 0;
  border: 0;
  border-top: 1px solid rgb(var(--v-theme-outline-variant));
}

.mb-viewer__pages,
.mb-viewer__text {
  width: 100%;
  max-width: 900px;
  height: 100%;
  overflow-y: auto;
}

.mb-viewer__pages {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
}

.mb-viewer__page {
  width: 100%;
  border-radius: 8px;
}

.mb-viewer__more {
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 13px;
}

.mb-viewer__text {
  margin: 0;
  padding: 24px;
  border-radius: 12px;
  background: rgb(var(--v-theme-surface-container-lowest));
  color: rgb(var(--v-theme-on-surface));
  font-size: 13px;
  line-height: 20px;
  white-space: pre-wrap;
}

.mb-viewer__picture {
  max-width: 100%;
  max-height: 100%;
  border-radius: 8px;
}

.mb-viewer__sound {
  width: min(480px, 100%);
}

@media (max-width: 599px) {
  .mb-viewer__body {
    padding: 0 8px 12px;
  }

  .mb-viewer__doc {
    padding: 24px 20px;
  }
}

.mb-viewer__problem {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 14px;
}

.mb-viewer__problem p {
  margin: 0;
}

.mb-viewer__meta {
  font-size: 13px;
}
</style>
