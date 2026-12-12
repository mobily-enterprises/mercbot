<script setup>
import SelectField from "@jskit-ai/http-web/client/components/SelectField";
import { computed, ref, useId, watch } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { VAULT_FIELDS } from "@local/account/shared/vault";
import { accountApi, saidByServer } from "./accountApi.js";
import { FIELD_TITLES, KIND_TITLES, ROW_LIMIT, guessKind, importItems, itemsFrom, matchColumns, previewValue, readCsvFile } from "./vaultImport.js";
import { useReturnFocus } from "./useReturnFocus.js";
import { usePhone } from "./usePhone.js";
import MercbotPill from "./MercbotPill.vue";

// Settings → Vault → Import from a CSV file (vaultImport.js): choose a file, say what's in it,
// check which column fills each field and what will be saved, then import.
const open = defineModel({ type: Boolean, default: false });
const titleId = useId();
useReturnFocus(open);
const emit = defineEmits(["imported"]);
// A phone's width (docs/ui-style.md, section 7), followed as the window changes.
const phone = usePhone();
// Closing while it imports does nothing: the import finishes first.
function close() {
  if (!busy.value) open.value = false;
}

const file = ref(null);
const header = ref([]);
const rows = ref([]);
const kind = ref("login");
const columns = ref({});
const problem = ref("");
const busy = ref(false);
// The rows an import that stopped part way added: importing again sends only the others.
const saved = ref(new Set());

function reset() {
  file.value = null;
  header.value = [];
  rows.value = [];
  columns.value = {};
  problem.value = "";
  saved.value = new Set();
}
watch(open, (value) => {
  if (value) reset();
});
// Once it has finished closing (unless it opened again meanwhile), the file read here, its passwords among it, is let
// go: it's kept until then so the closing dialog looks as it did.
function closed() {
  if (!open.value) reset();
}

async function choose(value) {
  const chosen = Array.isArray(value) ? value[0] : value;
  reset();
  file.value = chosen || null;
  if (!chosen) return;
  try {
    const [names = [], ...rest] = await readCsvFile(chosen);
    // Another file chosen while this one was read: its rows are the ones shown.
    if (file.value !== chosen) return;
    if (!rest.length) throw new Error("That file has no rows under its first one, which should name the columns.");
    if (rest.length > ROW_LIMIT) throw new Error(`That file has more than ${ROW_LIMIT.toLocaleString()} rows. Split it into smaller files.`);
    header.value = names.map((name, index) => String(name ?? "").trim() || `Column ${index + 1}`);
    rows.value = rest;
    kind.value = guessKind(header.value);
    columns.value = matchColumns(kind.value, header.value);
  } catch (error) {
    if (file.value === chosen) problem.value = error?.message || "That file couldn't be read.";
  }
}

function chooseKind(value) {
  kind.value = value;
  columns.value = matchColumns(value, header.value);
}

const fields = computed(() => VAULT_FIELDS[kind.value]);
const result = computed(() => itemsFrom(kind.value, rows.value, columns.value, saved.value));
const shownFields = computed(() => fields.value.filter((field) => columns.value[field] >= 0));
const ready = computed(() => Boolean(result.value.items.length));
const plural = (count, word) => `${count.toLocaleString()} ${word}${count === 1 ? "" : "s"}`;

async function run() {
  if (busy.value) return;
  busy.value = true;
  problem.value = "";
  const { items } = result.value;
  const { added, error } = await importItems(kind.value, items, accountApi.importVaultItems);
  busy.value = false;
  for (const item of items.slice(0, added)) saved.value.add(item.row);
  if (added) emit("imported", added);
  if (!error) {
    open.value = false;
    return;
  }
  const why = saidByServer(error, "The import didn't work. Try again.");
  problem.value = added
    ? `Added ${plural(added, "item")} before the import stopped. ${why} Select Import to add the others.`
    : `Nothing was imported. ${why}`;
}
</script>

<template>
  <!-- Vuetify's dialog, named by its title (MercbotDialogFrame.vue's way): one dialog, with none inside it. -->
  <v-dialog v-model="open" width="auto" :fullscreen="phone" scrim="scrim" :opacity="0.5" :persistent="busy" :aria-labelledby="titleId" @after-leave="closed">
    <div class="mb-ctemp mb-import" :class="{ 'mb-ctemp--phone': phone }">
      <div class="mb-ctemp__head">
        <button v-if="phone" type="button" class="mb-ctemp__close" aria-label="Close" :disabled="busy" @click="close">
          <v-icon icon="$close" size="18" />
        </button>
        <h2 :id="titleId" class="mb-ctemp__title">Import from a CSV file</h2>
        <button v-if="!phone" type="button" class="mb-ctemp__close" aria-label="Close" :disabled="busy" @click="close">
          <v-icon icon="$close" size="14" />
        </button>
      </div>
      <div class="mb-ctemp__body mb-ctemp__scroll">
        <p class="mb-import__lead">
          A .csv file whose first row names the columns, such as one exported from a password manager, a browser or an address book.
          It's read here, in your browser: only what you import is sent, and passwords and card details are sealed like items you add by hand.
        </p>
        <v-file-input
          :model-value="file"
          accept=".csv,text/csv"
          label="CSV file"
          density="comfortable"
          variant="outlined"
          prepend-icon=""
          prepend-inner-icon="$uploadArrow"
          hide-details
          :disabled="busy"
          @update:model-value="choose"
        />

        <template v-if="rows.length">
          <div class="mb-import__kinds">
            <span>The rows are</span>
            <!-- One kind is chosen: a screen reader hears which, as the toggle shows it (aria-pressed). -->
            <v-btn-toggle :model-value="kind" mandatory density="compact" :disabled="busy" role="group" aria-label="What the rows are" @update:model-value="chooseKind">
              <v-btn v-for="(title, value) in KIND_TITLES" :key="value" :value="value" size="small" :aria-pressed="kind === value">{{ title }}</v-btn>
            </v-btn-toggle>
          </div>

          <p class="mb-import__label">Which column fills each detail:</p>
          <div class="mb-import__columns">
            <!-- readable-check: allow selection-field - data: the chosen file's own column names, read in this browser, by position -->
            <SelectField
              v-for="field in fields"
              :key="field"
              v-model="columns[field]"
              class="mb-import__column"
              :label="FIELD_TITLES[field]"
              :items="[{ title: 'Not used', value: -1 }, ...header.map((name, index) => ({ title: name, value: index }))]"
              :disabled="busy"
              variant="outlined" density="comfortable" hide-details="auto"
            />
          </div>

          <p class="mb-import__count">
            {{ plural(result.items.length, "item") }} will be added<template v-if="result.skipped.length">; {{ plural(result.skipped.length, "row") }} can't be</template>.
          </p>
          <v-table v-if="result.items.length && shownFields.length" density="compact" class="mb-import__preview">
            <thead>
              <tr>
                <th>Row</th>
                <th v-for="field in shownFields" :key="field">{{ FIELD_TITLES[field] }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in result.items.slice(0, 5)" :key="item.row">
                <td>{{ item.row }}</td>
                <td v-for="field in shownFields" :key="field">{{ previewValue(field, item.data[field]) }}</td>
              </tr>
            </tbody>
          </v-table>
          <p v-if="result.items.length > 5" class="mb-import__note">The first 5 of {{ plural(result.items.length, "item") }}. Hidden values are saved as they are in the file.</p>
          <v-alert v-if="result.skipped.length" type="warning" variant="tonal" density="compact" class="mb-import__alert">
            <div v-for="entry in result.skipped.slice(0, 5)" :key="entry.row">Row {{ entry.row }}: {{ entry.problem }}</div>
            <div v-if="result.skipped.length > 5">And {{ plural(result.skipped.length - 5, "more row") }}.</div>
          </v-alert>
        </template>

        <v-alert v-if="problem" type="error" variant="tonal" density="compact" class="mb-import__alert" role="alert">{{ problem }}</v-alert>
      </div>
      <div class="mb-ctemp__foot">
        <MercbotPill :disabled="busy" @click="close">Cancel</MercbotPill>
        <MercbotPill v-pending="busy" tone="dark" :disabled="!ready" @click="run">
          {{ busy ? "Importing…" : `Import ${ready ? plural(result.items.length, "item") : ""}`.trim() }}
        </MercbotPill>
      </div>
    </div>
  </v-dialog>
</template>

<style scoped src="./MercbotChangeTemplateDialog.css"></style>
<style scoped>
/* A file and its preview: as tall as they need, at most the frame's 640px wide; on a phone the frame fills the screen. */
.mb-import:not(.mb-ctemp--phone) {
  width: min(640px, calc(100vw - 48px));
  height: auto;
}

.mb-import__lead,
.mb-import__note {
  margin: 0 0 16px;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-import__note {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 16px;
}

.mb-import__kinds {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin-top: 16px;
  font-size: 13px;
}

.mb-import__label,
.mb-import__count {
  margin: 16px 0 8px;
  font-size: 13px;
  line-height: 18px;
}

.mb-import__columns {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 10px;
}

.mb-import__column {
  min-width: 0;
}

.mb-import__preview {
  overflow-x: auto;
  font-size: 13px;
}

.mb-import__preview td {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-import__alert {
  margin-top: 12px;
}
</style>
