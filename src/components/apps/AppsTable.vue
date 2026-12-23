<script setup>
import { computed, inject, onMounted, reactive, ref, watch } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { useRoute } from "vue-router";
import ShellUpButton from "@jskit-ai/shell-web/client/components/ShellUpButton";
import FieldRemoval from "./FieldRemoval.vue";
import RecordDialog from "./RecordDialog.vue";
import AppPictureFailed from "./AppPictureFailed.vue";
import { appsApi, errorText } from "./appsApi.js";
import { fileUrl } from "@/components/mercbot/filesApi.js";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { linksOf } from "./tableLinks.js";
import SelectField from "@jskit-ai/http-web/client/components/SelectField";
import { accessOf, changeWithinRead, isCalculated, isFileField, isLookup, isPersonal, isPrivate, isRollup, isSequence, remindWords, sequenceValue, useCurrencySource, valuesIn } from "@local/apps/shared";
import { FIELD_TYPE_WORDS, changedBy, showValue, whenText as when } from "./appRuntime.js";
import { exportTable, importProblemsLead, importRows, matchColumns, readSheetFile } from "./sheets.js";
import { useSnackbar } from "./useSnackbar.js";
import { useReturnFocus } from "../mercbot/useReturnFocus.js";
import MercbotDialogFrame from "../mercbot/MercbotDialogFrame.vue";
import MercbotMenu from "../mercbot/MercbotMenu.vue";
import MercbotPill from "../mercbot/MercbotPill.vue";
import { NO_STAGE, STAGE_KEY, tableOnStage } from "../mercbot/stage.js";
import MercbotSwitch from "../mercbot/MercbotSwitch.vue";

// One table as a spreadsheet (D-35): search, sort, pages, add and edit records, mark obsolete
// (never delete) and restore, each record's history, and CSV/Excel import and export. Every write
// goes through the data gate.
const route = useRoute();
const paths = usePaths();
const key = computed(() => String(route.params.table || ""));
/**
 * On amazing mode's stage (MercbotStage.vue, plan item 22), whose × and Back are the way out: a linked table opens there
 * in this one's place, never on its own page.
 * @type {import("../mercbot/stage.js").StageHost}
 */
const stage = inject(STAGE_KEY, NO_STAGE);

const table = ref(null);
const tables = ref([]);
// The home's people, for person fields in the record dialog.
const people = ref([]);
const records = ref([]);
const total = ref(0);
const loading = ref(true);
const problem = ref("");
const options = reactive({ page: 1, itemsPerPage: 25, sortBy: [] });
const search = ref("");
const showObsolete = ref(false);
const editor = reactive({ open: false, record: null });
// A record's history, 50 changes at a time, newest first: `more` while older ones remain (Show older).
// One that couldn't load says so in the drawer (`problem`), with Try again, never "No changes recorded."
const history = reactive({ open: false, record: null, events: [], loading: false, more: false, problem: "" });
const { snackbar, notify, timeout: snackbarTimeout } = useSnackbar();
const fieldsDialog = reactive({ open: false, removing: null });
const importing = reactive({ open: false, file: null, rows: [], match: null, problem: "", errors: [], busy: false });
useReturnFocus(() => fieldsDialog.open);
useReturnFocus(() => importing.open);
const exporting = ref(false);
// Who may see and change the table's records (D-138): the home's owners and admins choose.
const canManage = ref(false);
const LEVELS = [
  { value: "everyone", title: "Everyone in the home" },
  { value: "managers", title: "Owners and admins" },
  { value: "people", title: "Owners, admins and people I choose" }
];
const access = reactive({ open: false, read: "everyone", change: "everyone", people: [], busy: false, problem: "" });
useReturnFocus(() => access.open);
// The server's rule (registry.js chooseAccess): whoever may change its records must be among those who may see them, so
// who can change has the choices wider than who can see turned off, and narrows with it.
const changeChoice = (level) => ({ disabled: !changeWithinRead(access.read, level.value) });
function chooseRead(read) {
  access.read = read;
  if (!changeWithinRead(read, access.change)) access.change = read;
}
const tableEntry = computed(() => tables.value.find((entry) => entry.key === key.value));
const personItems = computed(() => people.value.map((person) => ({ value: String(person.id), title: person.name })));
function openAccess() {
  Object.assign(access, { open: true, problem: "", busy: false }, accessOf(tableEntry.value));
}
async function saveAccess() {
  access.busy = true;
  access.problem = "";
  try {
    const { table: saved } = await appsApi.setTableAccess(key.value, { read: access.read, change: access.change, people: access.people });
    if (tableEntry.value) tableEntry.value.access = saved.access;
    access.open = false;
    notify("Saved.");
  } catch (error) {
    access.problem = errorText(error, "That didn't save.");
  } finally {
    access.busy = false;
  }
}

const fields = computed(() => (table.value?.fields || []).filter((field) => !field.obsolete));
// A record's picture that couldn't load (`pictureFailed`, by its file's path) says so in its 32px box (AppPictureFailed).
const failedPictures = reactive(new Set());
const pictureFailed = (path) => failedPictures.add(path);
/** A record's files of a file or picture field, as its cell shows them: its one, or each of several (D-334). */
const filesOf = (field, item) => (isFileField(field) ? valuesIn(field, item[field.id]).filter((file) => file?.path) : []);
// What this table links to, what links to it and what extends it (D-130), each opening that table.
const links = computed(() => {
  const found = linksOf(tableEntry.value, tables.value);
  return [["Links to", found.linksTo], ["Linked from", found.linkedFrom], ["Extended by", found.extendedBy]].filter(([, list]) => list.length);
});
// Calculated fields (D-78) are worked out on every read, not stored: the database can't search, sort, filter or
// group by them, which the table and its Fields say in a line, rather than leaving a column that doesn't sort.
const calculated = computed(() => fields.value.filter(isCalculated));
// A lookup (D-334) is filled in from the linked record as records are read: the database can't sort by it either.
const unsorted = (field) => isCalculated(field) || isLookup(field);
/**
 * A field in the table's field list, under its name: its type in words (a link names the table it links to), and what a
 * calculated field or a roll-up works out, the number a sequence starts from, or whom a date and time reminds (D-334), by
 * their names. Never its stored key or the type's code.
 */
function fieldWords(field) {
  const rollup = field.options?.rollup;
  const worked = isCalculated(field)
    ? ` · calculated: ${field.options.formula}`
    : isRollup(field)
      ? ` · ${rollup.measure}${rollup.field ? ` of ${rollup.field}` : ""} of linked ${rollup.from}${rollup.where ? ` where ${rollup.where.slice(1)}` : ""}`
      : isSequence(field)
        ? ` · from ${sequenceValue(field, field.options?.start ?? 1)}`
        : isLookup(field)
          ? ` · ${field.options.field} of the record ${field.options.link} links to`
          : field.options?.remind
            ? ` · ${remindWords(tableEntry.value, field.options.remind, (person) => person.label)}`
            : "";
  const target = field.type === "link" ? tables.value.find((entry) => entry.id === field.options?.target)?.label : "";
  const type = target ? `Link to ${target}` : FIELD_TYPE_WORDS[field.type] || field.type;
  return `${type}${worked}`;
}
const calculatedNames = computed(() => calculated.value.map((field) => field.label).join(", "));
const headers = computed(() => [
  // A calculated field (D-78) isn't stored, so the database can't sort by it.
  ...fields.value.map((field) => ({ title: field.label, key: field.id, sortable: !unsorted(field) })),
  { title: "", key: "actions", sortable: false, align: "end", width: 1 }
]);
const fail = (error) => notify(errorText(error, "That didn't work."), "error");

// A newer read wins: the answer for a table, page or search left meanwhile is dropped, never shown over the next one's.
let reads = 0;
async function load() {
  const turn = ++reads;
  loading.value = true;
  problem.value = "";
  try {
    const sort = options.sortBy[0];
    const result = await appsApi.records(key.value, {
      page: options.page,
      size: options.itemsPerPage,
      search: search.value,
      sort: sort?.key,
      desc: sort?.order === "desc" ? "true" : undefined,
      obsolete: showObsolete.value ? "true" : undefined
    });
    if (turn !== reads) return;
    // Its money shows in the home's currency, which the read says (bare while the home has none).
    useCurrencySource(() => result.currency || null);
    table.value = result.table;
    records.value = result.records;
    total.value = result.total ?? result.records.length;
  } catch (error) {
    // A refusal (a private table, D-138) says the server's own words.
    if (turn === reads) problem.value = error?.status === 404 ? "This table doesn't exist in this home." : errorText(error, "The table couldn't load.");
  } finally {
    if (turn === reads) loading.value = false;
  }
}

// The home's tables and people (this table's links, who can see it, a person field's choices): a read that failed says
// so in the server's words, with Try again, rather than the table seeming to have no links and the home no people.
const tablesProblem = ref("");
async function loadTables() {
  tablesProblem.value = "";
  try {
    const read = await appsApi.tables({ brief: true });
    tables.value = read.tables;
    people.value = read.people || [];
    canManage.value = Boolean(read.canManage);
  } catch (error) {
    tablesProblem.value = errorText(error, "The home's tables and people couldn't load, so links, who can see this table and people to pick are missing.");
  }
}
onMounted(loadTables);
let timer = null;
watch(search, () => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    options.page = 1;
    load();
  }, 300);
});
// Showing obsolete records or not changes which records there are: from their first page, as a search does.
watch(showObsolete, () => {
  options.page = 1;
  load();
});
// What the table says with no rows: nothing yet, or nothing matching the search, which it offers to clear; nothing while
// its read failed, which the alert above says.
const noData = computed(() => (problem.value ? "" : search.value ? "Nothing matches that search." : "No records yet."));
const clearSearch = () => {
  search.value = "";
};
// Another table (a Related or links chip): the open record belongs to the one before, so its dialog closes, and it starts
// at its first page in its own order (the sort named a field of the table before).
watch(key, () => {
  Object.assign(editor, { open: false, record: null });
  Object.assign(options, { page: 1, sortBy: [] });
  load();
});

function onOptions(next) {
  Object.assign(options, { page: next.page, itemsPerPage: next.itemsPerPage, sortBy: next.sortBy });
  load();
}

const edit = (record = null) => Object.assign(editor, { open: true, record });

// Marking a record obsolete can be taken back, so it happens at once, its snackbar naming it with Undo, which restores
// it, as Restore in its menu does.
async function setObsolete(record, obsolete) {
  const name = titleOf(record);
  try {
    await (obsolete ? appsApi.obsoleteRecord(key.value, record.id) : appsApi.restoreRecord(key.value, record.id));
    if (obsolete) notify(`${name} is marked obsolete. It's hidden, not deleted.`, undefined, { label: "Undo", run: () => setObsolete(record, false) });
    else notify(`${name} is back.`);
    await load();
  } catch (error) {
    fail(error);
  }
}

async function openHistory(record) {
  Object.assign(history, { open: true, record, events: [], loading: true, more: false, problem: "" });
  await moreHistory();
}

/** The next page of the open record's history: its first, or (`before` its last change shown) the older ones. */
async function moreHistory() {
  const record = history.record;
  const before = history.events.at(-1)?.id ?? null;
  history.loading = true;
  history.problem = "";
  try {
    const page = await appsApi.recordHistory(key.value, record.id, before);
    if (history.record !== record) return;
    history.events = [...history.events, ...page.events];
    history.more = Boolean(page.more);
  } catch (error) {
    if (history.record === record) history.problem = errorText(error, "The history couldn't load.");
  } finally {
    history.loading = false;
  }
}

async function download(format) {
  exporting.value = true;
  try {
    const count = await exportTable(key.value, format);
    notify(`Exported ${count} record${count === 1 ? "" : "s"}.`);
  } catch (error) {
    fail(error);
  } finally {
    exporting.value = false;
  }
}

const openImport = () => Object.assign(importing, { open: true, file: null, rows: [], match: null, problem: "", errors: [], busy: false });

async function readFile(value) {
  const file = Array.isArray(value) ? value[0] : value;
  Object.assign(importing, { file: file || null, rows: [], match: null, problem: "", errors: [] });
  if (!file) return;
  try {
    const [header = [], ...rows] = await readSheetFile(file);
    importing.rows = rows;
    importing.match = matchColumns(table.value, header);
    if (!importing.match.columns.some(Boolean)) importing.problem = "No column's heading matches a field of this table. The first row should name the fields.";
  } catch (error) {
    importing.problem = error?.message || "That file couldn't be read.";
  }
}

async function runImport() {
  importing.busy = true;
  importing.errors = [];
  try {
    // The whole file or none of it (decision of 2026-12-12): a file too big to send is refused before it goes.
    const { imported, errors, refused } = await importRows(key.value, importing.file, importing.rows, importing.match.columns);
    if (refused) {
      importing.problem = refused;
      return;
    }
    if (errors.length) {
      importing.errors = errors;
      return;
    }
    importing.open = false;
    notify(`Imported ${imported} record${imported === 1 ? "" : "s"}.`);
    await load();
  } catch (error) {
    importing.problem = errorText(error, "The import didn't work.");
  } finally {
    importing.busy = false;
  }
}
const usedColumns = computed(() => [...new Set((importing.match?.columns || []).filter(Boolean).map((field) => field.label))]);

const fieldById = (id) => table.value?.fields.find((field) => field.id === id);
const what = { create: "added it", update: "changed it", obsolete: "marked it obsolete", restore: "restored it" };
// A record's name: its title, else (none, or blank) its number, as its dialog names it (RecordDialog.vue).
const titleOf = (record) => (record ? String(record[table.value?.titleFieldId] ?? "").trim() || `#${record.id}` : "");
</script>

<template>
  <div class="apps-table">
    <header class="apps-table__bar">
      <ShellUpButton v-if="!stage.on" />
      <h1 class="apps-table__title">{{ table?.label }}</h1>
      <v-chip v-if="isPrivate(tableEntry)" size="x-small" variant="tonal" prepend-icon="$lock" class="ml-2" data-testid="apps-table-private">Private</v-chip>
      <!-- Each person's own (D-145): everyone here sees only the records that are theirs. -->
      <v-chip v-if="isPersonal(tableEntry)" size="x-small" variant="tonal" prepend-icon="$person" class="ml-2" data-testid="apps-table-personal">Each person's own</v-chip>
      <v-spacer />
      <v-btn v-if="canManage" variant="text" :disabled="!table" data-testid="apps-table-access" @click="openAccess">Who can see it</v-btn>
      <v-btn variant="text" :disabled="!table" @click="Object.assign(fieldsDialog, { open: true, removing: null })">Fields</v-btn>
      <v-btn variant="text" :disabled="!table" prepend-icon="$uploadArrow" @click="openImport">Import</v-btn>
      <MercbotMenu>
        <template #activator="{ props: menuProps }">
          <v-btn v-bind="menuProps" v-pending="exporting" variant="text" :disabled="!table" prepend-icon="$download">Export</v-btn>
        </template>
        <template #default="{ menu }">
          <v-list v-bind="menu" density="compact">
            <v-list-item role="menuitem" title="CSV (.csv)" @click="download('csv')" />
            <v-list-item role="menuitem" title="Excel (.xlsx)" @click="download('xlsx')" />
          </v-list>
        </template>
      </MercbotMenu>
      <MercbotPill tone="dark" :disabled="!table" @click="edit()"><v-icon icon="$add" size="16" aria-hidden="true" />New record</MercbotPill>
    </header>

    <main class="apps-table__main">
      <v-alert v-if="problem" type="error" variant="tonal" density="compact" class="mb-4" data-testid="apps-table-problem">
        {{ problem }}
        <template #append><v-btn variant="text" size="small" @click="load">Try again</v-btn></template>
      </v-alert>
      <v-alert v-if="tablesProblem" type="error" variant="tonal" density="compact" class="mb-4">
        {{ tablesProblem }}
        <template #append><v-btn variant="text" size="small" @click="loadTables">Try again</v-btn></template>
      </v-alert>
      <div class="d-flex align-center flex-wrap ga-4 mb-4">
        <v-text-field v-model="search" label="Search" density="comfortable" variant="outlined" hide-details clearable class="apps-table__search" />
        <label class="apps-table__switch"><MercbotSwitch v-model="showObsolete" label="Show obsolete" />Show obsolete</label>
      </div>
      <div v-if="links.length" class="d-flex flex-wrap align-center ga-4 mb-3" data-testid="apps-table-links">
        <span v-for="[label, list] in links" :key="label" class="d-inline-flex flex-wrap align-center ga-1">
          <span class="mb-text-12 text-on-surface-variant">{{ label }}</span>
          <v-chip v-for="linked in list" :key="linked.id" :to="stage.on ? undefined : paths.page(`/apps/data/${linked.key}`)" size="small" variant="tonal" @click="stage.on && stage.open(tableOnStage(linked))">{{ linked.label }}</v-chip>
        </span>
      </div>
      <p v-if="calculated.length" class="text-on-surface-variant mb-3" data-testid="apps-table-calculated-note">
        Search and sorting leave out {{ calculatedNames }}: {{ calculated.length === 1 ? "it's" : "they're" }} calculated each time a record is shown, not stored.
      </p>
      <v-card flat>
        <v-data-table-server
          :headers="headers"
          :items="records"
          :items-length="total"
          :loading="loading"
          :page="options.page"
          :items-per-page="options.itemsPerPage"
          :sort-by="options.sortBy"
          item-value="id"
          hover
          @update:options="onOptions"
          @click:row="(_event, { item }) => !item.obsolete && edit(item)"
        >
          <template #loading><v-skeleton-loader type="table-row@5" /></template>
          <template v-for="field in fields" :key="field.id" #[`item.${field.id}`]="{ item }">
            <!-- A record's picture as a thumbnail, its file as a link (D-130), each of a field holding several (D-334); the
                 click opens the file, not the record. -->
            <span v-if="filesOf(field, item).length" class="d-inline-flex flex-wrap align-center ga-2">
              <a v-for="file in filesOf(field, item)" :key="file.path" :href="fileUrl(null, file.path, { download: field.type !== 'image', chat: null })" target="_blank" rel="noopener" class="d-inline-flex align-center ga-2" @click.stop>
                <AppPictureFailed v-if="field.type === 'image' && failedPictures.has(file.path)" :name="file.name" :size="32" />
                <v-img v-else-if="field.type === 'image'" :src="fileUrl(null, file.path, { download: false, chat: null })" :alt="file.name" width="32" height="32" cover rounded="lg" class="flex-grow-0" @error="pictureFailed(file.path)" />
                <span v-else>{{ file.name }}</span>
              </a>
            </span>
            <span v-else :class="{ 'text-disabled': item.obsolete }">{{ showValue(field, item[field.id]) }}</span>
          </template>
          <template #[`item.actions`]="{ item }">
            <div class="d-flex align-center justify-end ga-1">
              <v-chip v-if="item.obsolete" size="x-small" variant="tonal">Obsolete</v-chip>
              <MercbotMenu>
                <template #activator="{ props: menuProps }">
                  <v-btn
                    v-bind="menuProps"
                    icon="$moreVert"
                    variant="text"
                    size="small"
                    :aria-label="`More actions for ${titleOf(item)}`"
                    @click.stop
                  />
                </template>
                <template #default="{ menu }">
                  <v-list v-bind="menu" density="compact">
                    <v-list-item v-if="!item.obsolete" role="menuitem" title="Edit" @click="edit(item)" />
                    <v-list-item role="menuitem" title="History" @click="openHistory(item)" />
                    <v-list-item v-if="!item.obsolete" role="menuitem" title="Mark obsolete" @click="setObsolete(item, true)" />
                    <v-list-item v-else role="menuitem" title="Restore" @click="setObsolete(item, false)" />
                  </v-list>
                </template>
              </MercbotMenu>
            </div>
          </template>
          <template #no-data>
            <span v-if="noData" class="d-inline-flex align-center flex-wrap ga-2 text-on-surface-variant">
              {{ noData }}
              <v-btn v-if="search" variant="text" size="small" @click="clearSearch">Clear search</v-btn>
            </span>
          </template>
        </v-data-table-server>
      </v-card>
    </main>

    <RecordDialog v-model:open="editor.open" :table="table" :tables="tables" :people="people" :record="editor.record" @saved="() => { notify('Saved.'); load(); }" @changed="load" />

    <MercbotDialogFrame :open="fieldsDialog.open" :title="`Fields of ${table?.label || ''}`" :width="560" @close="fieldsDialog.open = false">
      <FieldRemoval v-if="fieldsDialog.removing" :key="fieldsDialog.removing" :field-id="fieldsDialog.removing" @cancel="fieldsDialog.removing = null" @done="() => { notify('Field removed.'); load(); }" />
      <template v-else>
        <div class="text-on-surface-variant mb-3">Ask the Builder to add or rename fields. Removing one keeps its data.</div>
        <v-list density="compact" class="pa-0">
          <v-list-item v-for="field in fields" :key="field.id" :title="field.label" :subtitle="fieldWords(field)">
            <template #append><v-btn size="small" variant="text" color="error" @click="fieldsDialog.removing = field.id">Remove…</v-btn></template>
          </v-list-item>
        </v-list>
        <div v-if="calculated.length" class="text-on-surface-variant mt-2" data-testid="apps-fields-calculated-note">
          Calculated fields aren't stored, so lists can't group by them, and filter or sort by one only when it's a number worked out by adding, subtracting, multiplying or dividing number fields. If you need more, ask the Builder for a stored field instead.
        </div>
      </template>
      <template v-if="!fieldsDialog.removing" #actions>
        <MercbotPill @click="fieldsDialog.open = false">Close</MercbotPill>
      </template>
    </MercbotDialogFrame>

    <MercbotDialogFrame :open="access.open" :title="`Who can see ${table?.label || ''}`" :width="520" @close="access.open = access.busy">
      <div class="text-on-surface-variant mb-4">
        Anyone not chosen here can't open its records anywhere: in apps, here, through bots, searches, exports or scripts. Owners and admins always can.
      </div>
      <v-select :model-value="access.read" :items="LEVELS" label="Who can see its records" variant="outlined" density="comfortable" class="mb-2" :disabled="access.busy" @update:model-value="chooseRead" />
      <v-select v-model="access.change" :items="LEVELS" :item-props="changeChoice" label="Who can change them" variant="outlined" density="comfortable" class="mb-2" :disabled="access.busy" />
      <SelectField
        v-if="access.read === 'people' || access.change === 'people'"
        v-model="access.people"
        :items="personItems"
        :loading="!people.length"
        multiple
        chips
        label="People"
        variant="outlined"
        density="comfortable"
        :disabled="access.busy"
      />
      <div v-if="access.problem" class="text-error mt-2" role="alert">{{ access.problem }}</div>
      <template #actions>
        <MercbotPill :disabled="access.busy" @click="access.open = false">Cancel</MercbotPill>
        <MercbotPill v-pending="access.busy" tone="dark" @click="saveAccess">Save</MercbotPill>
      </template>
    </MercbotDialogFrame>

    <MercbotDialogFrame :open="importing.open" :title="`Import into ${table?.label || ''}`" :width="560" :frame="{ 'data-testid': 'apps-table-import' }" @close="importing.open = importing.busy">
      <div class="text-on-surface-variant mb-4">
        A .csv or .xlsx file whose first row names the fields. Each row becomes a new record. If any row has a problem, nothing is added.
      </div>
      <v-file-input :model-value="importing.file" accept=".csv,.xlsx" label="File" density="comfortable" variant="outlined" prepend-icon="" prepend-inner-icon="$uploadArrow" hide-details :disabled="importing.busy" @update:model-value="readFile" />
      <template v-if="importing.match && !importing.problem">
        <div class="mt-4">{{ importing.rows.length }} row{{ importing.rows.length === 1 ? "" : "s" }}. Filling: {{ usedColumns.join(", ") }}.</div>
        <div v-if="importing.match.ignored.length" class="text-on-surface-variant mt-1">Not used (no field with that name): {{ importing.match.ignored.join(", ") }}.</div>
        <div v-if="importing.match.calculated.length" class="text-on-surface-variant mt-1">Not used (calculated, worked out again): {{ importing.match.calculated.join(", ") }}.</div>
        <v-alert v-if="importing.match.missing.length" type="warning" variant="tonal" density="compact" class="mt-3">
          Required, but no column: {{ importing.match.missing.map((field) => field.label).join(", ") }}.
        </v-alert>
      </template>
      <v-alert v-if="importing.problem" type="error" variant="tonal" density="compact" class="mt-3">{{ importing.problem }}</v-alert>
      <v-alert v-if="importing.errors.length" type="error" variant="tonal" density="compact" class="mt-3">
        <div class="mb-1">{{ importProblemsLead(importing.errors) }}</div>
        <div v-for="error in importing.errors" :key="`${error.row}-${error.message}`">Row {{ error.row }}: {{ error.message }}</div>
      </v-alert>
      <template #actions>
        <MercbotPill :disabled="importing.busy" @click="importing.open = false">Cancel</MercbotPill>
        <MercbotPill v-pending="importing.busy" tone="dark" :disabled="!importing.rows.length || !usedColumns.length || Boolean(importing.problem)" @click="runImport">
          {{ `Import ${importing.rows.length || ""} record${importing.rows.length === 1 ? "" : "s"}` }}
        </MercbotPill>
      </template>
    </MercbotDialogFrame>

    <v-navigation-drawer v-model="history.open" location="right" temporary width="420">
      <div class="pa-4">
        <h2 class="apps-table__history-title mb-3">History of {{ titleOf(history.record) }}</h2>
        <v-skeleton-loader v-if="history.loading && !history.events.length" type="list-item-two-line@3" />
        <div v-else-if="!history.events.length && !history.problem" class="text-on-surface-variant">No changes recorded.</div>
        <v-card v-for="event in history.events" :key="event.id" flat class="pa-3 mb-2">
          <div><strong>{{ changedBy(event).who }}</strong> {{ what[event.action] || event.action }}{{ changedBy(event).through }}</div>
          <div class="mb-text-12 text-on-surface-variant">{{ when(event.at) }}</div>
          <div v-for="(pair, fieldId) in event.changes" :key="fieldId">
            {{ fieldById(fieldId)?.label || "A removed field" }}:
            <span v-if="event.action === 'update'" class="text-on-surface-variant">{{ showValue(fieldById(fieldId), pair[0]) }} → </span>{{ showValue(fieldById(fieldId), pair[1]) }}
          </div>
        </v-card>
        <v-alert v-if="history.problem" type="error" variant="tonal" density="compact" class="mb-2">
          {{ history.problem }}
          <template #append><v-btn variant="text" size="small" @click="moreHistory">Try again</v-btn></template>
        </v-alert>
        <v-btn v-else-if="history.more" variant="text" :disabled="history.loading" @click="moreHistory">{{ history.loading ? "Loading…" : "Show older" }}</v-btn>
      </div>
    </v-navigation-drawer>

    <v-snackbar v-model="snackbar.open" :color="snackbar.color" :timeout="snackbarTimeout">
      {{ snackbar.text }}
      <template v-if="snackbar.action" #actions>
        <v-btn variant="text" @click="snackbar.open = false; snackbar.action.run()">{{ snackbar.action.label }}</v-btn>
      </template>
    </v-snackbar>
  </div>
</template>

<style scoped>
/* My data's own words are ordinary UI text, 13px (docs/ui-style.md, section 2), where the page's would be 16. */
.apps-table {
  font-size: 13px;
  line-height: 18px;
}
.apps-table__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  padding: 8px 16px;
  border-bottom: 1px solid rgb(var(--v-theme-outline-variant));
}
/* The table's name heads the page: 15px at 600, one line (section 2). */
.apps-table__title {
  min-width: 0;
  margin: 0;
  overflow: hidden;
  font-size: 15px;
  line-height: 20px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.apps-table__history-title {
  font-size: 15px;
  line-height: 20px;
  font-weight: 600;
}
.apps-table__switch {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
}
.apps-table__main {
  padding: 24px;
}
.apps-table__search {
  max-width: 320px;
}
</style>
