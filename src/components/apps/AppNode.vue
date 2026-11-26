<script setup>
import { computed, defineAsyncComponent, inject, ref } from "vue";
import AppForm from "./AppForm.vue";
import MercbotConfirmDialog from "@/components/mercbot/MercbotConfirmDialog.vue";
import { isCalculated, progressPercent } from "@local/apps/shared";
import { FIELD_REFERENCE, ICON_PATHS, groupLabel, refersToRemovedField, showValue } from "./appRuntime.js";
import { APP_FORM_KEY, APP_SCREEN_KEY, NO_APP_FORM, useAppArea } from "./screenKeys.js";
import { fileUrl } from "@/components/mercbot/filesApi.js";

// Chart.js loads only on screens that show a chart.
const AppChart = defineAsyncComponent(() => import("./AppChart.vue"));
// Boards, calendars and timelines (D-140) load only on screens that show one.
const AppBoard = defineAsyncComponent(() => import("./AppBoard.vue"));
const AppCalendar = defineAsyncComponent(() => import("./AppCalendar.vue"));
const AppTimeline = defineAsyncComponent(() => import("./AppTimeline.vue"));
// Views load only on screens that show one, and they draw AppNode themselves.
const AppViewPart = defineAsyncComponent(() => import("./AppViewPart.vue"));

// One part of an app screen (D-35): only the catalog's parts, drawn with Vuetify and the app's
// theme, restyled as the app's own CSS likes (`app-node--<type>`, and `.x-<name>` for each name in
// the part's `class`). `path` is where the part sits in the stored screen, so a button can ask the
// server to run exactly its own steps.
defineOptions({ name: "AppNode" });

const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true },
  scope: { type: Object, default: () => ({}) }
});

/** @type {import("../../types.js").ScreenRuntime} */
const runtime = inject(APP_SCREEN_KEY);
const appArea = useAppArea();
const classes = computed(() => [`app-node--${props.node.type}`, ...String(props.node.class || "").split(/\s+/u).filter(Boolean).map((name) => `x-${name}`)]);
/** @type {import("../../types.js").AppForm} */
const form = inject(APP_FORM_KEY, NO_APP_FORM);
const tones = { success: "success", warning: "warning", danger: "error", primary: "primary", neutral: undefined };
// A text part's size on Mercbot's type scale (docs/ui-style.md, section 2): a page's title, a section's, and reading
// text. Its `app-text--<size>` class is the size's name for the app's own CSS, whatever the scale's class.
const sizes = { headline: "mb-text-22", title: "mb-text-18", body: "mb-text-14" };
const textClasses = (size = "body") => [`app-text--${size}`, sizes[size]];

const value = (setting, scope = props.scope) => runtime.evaluate(setting, scope);
const visible = computed(() => props.node.showIf === undefined || value(props.node.showIf) === true);
const queryName = computed(() => runtime.referenced(props.node.rows));
const isLoading = (name) => Boolean(name) && runtime.loading.has(name);

// A plain field reference is shown by the field's type (dates, money, links, yes/no).
function shown(setting, scope = props.scope, record = null, table = null) {
  const match = FIELD_REFERENCE.exec(String(setting || ""));
  if (match && record && table) {
    const field = table.fields.find((entry) => entry.key === match[1]);
    if (field) return showValue(field, record[field.key]);
  }
  const result = value(setting, scope);
  return result === undefined || result === null || result === "" ? "—" : String(result);
}

// A plain reference to a picture field shows the picture, small, where the person can open the home's files.
function pictureOf(setting, record, table) {
  const key = FIELD_REFERENCE.exec(String(setting || ""))?.[1];
  const field = key && record && table?.fields.find((entry) => entry.key === key);
  const picture = field?.type === "image" && runtime.showsPictures ? record[key] : null;
  return picture?.path ? { src: fileUrl(null, picture.path, { download: false, chat: null }), name: picture.name } : null;
}

// `field` parts: "=data.<query>.<field>" reads the record directly.
const fieldSource = computed(() => {
  const match = /^=data\.(\w+)\.\w+$/u.exec(String(props.node.value || ""));
  return match ? { record: runtime.data[match[1]], table: runtime.queryTable(match[1]), name: match[1] } : null;
});

const rows = computed(() => (Array.isArray(runtime.data[queryName.value]) ? runtime.data[queryName.value] : []));
const columns = computed(() => (props.node.columns || []).filter((column) => !refersToRemovedField(column.value)));
// The query the part reads, as the screen defines it.
const screenQuery = computed(() => runtime.screen.data?.[queryName.value]);
// A list's paging, sorting and search (a table of a list query): a column that shows one stored field sorts by it.
const browsing = computed(() => props.node.type === "table" && Boolean(screenQuery.value?.from) && !screenQuery.value?.groupBy);
const list = computed(() => runtime.lists?.[queryName.value] || { page: 1, sort: "", search: "", total: null });
const pageSize = computed(() => screenQuery.value?.limit ?? 100);
const pages = computed(() => (list.value.total ? Math.ceil(list.value.total / pageSize.value) : 1));
function sortKeyOf(column) {
  const key = FIELD_REFERENCE.exec(String(column.value || ""))?.[1];
  const field = key && runtime.queryTable(queryName.value)?.fields.find((entry) => entry.key === key && !entry.obsolete);
  // A calculated number sorts in the database when it's arithmetic over number fields; the server keeps the screen's
  // own order for any other.
  return browsing.value && field && (!isCalculated(field) || ["number", "money"].includes(field.type)) ? key : null;
}
function sortBy(column) {
  const key = sortKeyOf(column);
  if (!key) return;
  runtime.browse(queryName.value, { sort: list.value.sort === key ? `-${key}` : list.value.sort === `-${key}` ? "" : key });
}
const sortMark = (column) => {
  const key = sortKeyOf(column);
  return !key ? "" : list.value.sort === key ? "▲" : list.value.sort === `-${key}` ? "▼" : "";
};
let searching = null;
function searchFor(text) {
  clearTimeout(searching);
  searching = setTimeout(() => runtime.browse(queryName.value, { search: String(text || "") }), 300);
}
const rowScope = (record) => runtime.rowScope(props.node.rows, record);
const maxTotal = computed(() => Math.max(1, ...rows.value.map((item) => Math.abs(item.total ?? item.count ?? 0))));
const groupField = computed(() => runtime.queryTable(queryName.value)?.fields.find((entry) => entry.key === screenQuery.value?.groupBy) || null);
const measureField = computed(() => runtime.queryTable(queryName.value)?.fields.find((entry) => entry.key === (screenQuery.value?.sum || screenQuery.value?.avg)) || null);
const totalText = (item) => (measureField.value ? showValue(measureField.value, item.total) : String(item.count));
// One figure across every group, when the query asks for it.
const grandTotalText = computed(() => {
  const grand = runtime.grandTotals?.[queryName.value];
  if (!grand) return "";
  return measureField.value && props.node.measure !== "count" ? showValue(measureField.value, grand.total) : String(grand.count);
});

// A progress bar (D-143): its value out of its most (100 unless it says), as a whole percentage from 0 to 100.
const percent = computed(() => progressPercent(value(props.node.value), props.node.max === undefined ? 100 : value(props.node.max)));

const stateName = computed(() => String(props.node.bind || "").split(".")[1]);
const inputValue = computed({
  get: () => runtime.state?.[stateName.value],
  set: (next) => {
    if (runtime.state) runtime.state[stateName.value] = props.node.inputType === "number" ? Number(next || 0) : (next ?? "");
  }
});

// A button with `confirm` (D-140) asks "Are you sure?" in its own words first.
const confirming = ref(false);
const pressButton = () => (props.node.confirm ? (confirming.value = true) : press());
function press(record = null) {
  const steps = `${props.path}/do`;
  if (form !== NO_APP_FORM) return form.submit(steps);
  return runtime.run(steps, { row: record?.id ?? props.scope.record?.id ?? null });
}
const openRow = (record) => props.node.onRowClick && runtime.run(`${props.path}/onRowClick`, { row: record.id });
</script>

<template>
  <!-- display: contents — the wrapper only marks where the part sits, for Point and ask. -->
  <div v-if="visible" class="app-node" :class="classes" :data-app-path="path" :data-app-type="node.type" :data-app-label="String(value(node.label) ?? value(node.value) ?? '')">
    <div v-if="node.type === 'row'" class="d-flex align-center flex-wrap ga-3">
      <AppNode v-for="(child, index) in node.content" :key="index" :node="child" :path="`${path}/content/${index}`" :scope="scope" />
    </div>

    <v-row v-else-if="node.type === 'grid'" dense>
      <v-col v-for="(child, index) in node.content" :key="index" cols="12" :md="12 / (node.columns || 1)">
        <AppNode :node="child" :path="`${path}/content/${index}`" :scope="scope" />
      </v-col>
    </v-row>

    <template v-else-if="node.type === 'text'">
      <v-skeleton-loader v-if="fieldSource && isLoading(fieldSource.name)" type="heading" width="240" />
      <span v-else :class="textClasses(node.size)">{{ shown(node.value, scope, fieldSource?.record, fieldSource?.table) }}</span>
    </template>

    <v-chip v-else-if="node.type === 'chip'" size="small" :color="tones[value(node.tone)]" variant="tonal">{{ value(node.value) }}</v-chip>

    <v-spacer v-else-if="node.type === 'spacer'" />

    <template v-else-if="node.type === 'button'">
      <v-btn
        :color="node.emphasis === 'primary' ? 'primary' : undefined"
        :variant="node.emphasis === 'primary' ? 'flat' : 'text'"
        :prepend-icon="ICON_PATHS[node.icon]"
        :disabled="value(node.disabled) === true || runtime.busy.value || form.busy.value"
        @click.stop="pressButton()"
      >
        {{ form.waitingFor.value === `${path}/do` ? "Waiting for the file…" : value(node.label) }}
      </v-btn>
      <MercbotConfirmDialog
        v-if="node.confirm"
        v-model="confirming"
        :title="String(value(node.confirm) ?? '')"
        :confirm-label="String(value(node.label) ?? 'OK')"
        :danger="false"
        @confirm="press()"
      />
    </template>

    <v-text-field
      v-else-if="node.type === 'input'"
      v-model="inputValue"
      :label="value(node.label)"
      :type="node.inputType || 'text'"
      :prepend-inner-icon="ICON_PATHS[node.icon]"
      density="comfortable"
      variant="outlined"
      hide-details
      clearable
      class="app-input"
    />

    <v-card v-else-if="node.type === 'table'" flat>
      <v-text-field
        v-if="browsing && node.search"
        :model-value="list.search"
        :label="typeof node.search === 'string' ? node.search : 'Search'"
        prepend-inner-icon="$search"
        variant="outlined"
        density="compact"
        hide-details
        clearable
        class="mb-2 app-list-search"
        @update:model-value="searchFor"
      />
      <v-table hover>
        <thead>
          <tr>
            <th v-for="column in columns" :key="column.label" :aria-sort="sortMark(column) === '▲' ? 'ascending' : sortMark(column) === '▼' ? 'descending' : undefined">
              <button v-if="sortKeyOf(column)" type="button" class="app-sort" @click="sortBy(column)">{{ column.label }} <span aria-hidden="true">{{ sortMark(column) }}</span></button>
              <template v-else>{{ column.label }}</template>
            </th>
            <th v-if="node.rowActions?.length" class="text-right app-actions-column" />
          </tr>
        </thead>
        <tbody v-if="isLoading(queryName)">
          <tr v-for="index in 4" :key="index">
            <td v-for="column in columns" :key="column.label"><v-skeleton-loader type="text" /></td>
            <td v-if="node.rowActions?.length" />
          </tr>
        </tbody>
        <tbody v-else>
          <tr v-for="(record, rowIndex) in rows" :key="record.id ?? rowIndex" :class="{ 'app-clickable': node.onRowClick }" @click="openRow(record)">
            <td v-for="column in columns" :key="column.label">
              <v-img
                v-if="pictureOf(column.value, record, rowScope(record).table)"
                :src="pictureOf(column.value, record, rowScope(record).table).src"
                :alt="pictureOf(column.value, record, rowScope(record).table).name"
                width="40"
                height="40"
                cover
                rounded="sm"
                class="bg-surface-container-low"
              />
              <v-chip v-else-if="column.display === 'chip'" size="small" variant="tonal">{{ shown(column.value, rowScope(record), record, rowScope(record).table) }}</v-chip>
              <template v-else>{{ shown(column.value, rowScope(record), record, rowScope(record).table) }}</template>
            </td>
            <td v-if="node.rowActions?.length" class="text-right text-no-wrap">
              <AppNode v-for="(action, index) in node.rowActions" :key="index" :node="action" :path="`${path}/rowActions/${index}`" :scope="rowScope(record)" />
            </td>
          </tr>
          <tr v-if="!rows.length">
            <td :colspan="columns.length + 1" class="text-medium-emphasis">
              {{
                runtime.attention[queryName] === "private"
                  ? "This list isn't available to you: its table is private."
                  : runtime.attention[queryName]
                    ? "This list needs attention: it uses a field that has been removed. Ask the Builder to tidy it."
                    : list.search ? "Nothing matches that search." : "Nothing here yet."
              }}
            </td>
          </tr>
        </tbody>
      </v-table>
      <div v-if="browsing && pages > 1" class="d-flex align-center justify-end ga-2 mt-2 text-body-2">
        <span class="text-medium-emphasis">{{ (list.page - 1) * pageSize + 1 }}–{{ Math.min(list.page * pageSize, list.total) }} of {{ list.total }}</span>
        <v-btn icon="$chevronLeft" size="small" variant="text" aria-label="Previous page" :disabled="list.page <= 1" @click="runtime.browse(queryName, { page: list.page - 1 })" />
        <v-btn icon="$chevronRight" size="small" variant="text" aria-label="Next page" :disabled="list.page >= pages" @click="runtime.browse(queryName, { page: list.page + 1 })" />
      </div>
    </v-card>

    <div v-else-if="node.type === 'field'" class="py-2">
      <div class="text-caption text-medium-emphasis">{{ value(node.label) }}</div>
      <v-skeleton-loader v-if="fieldSource && isLoading(fieldSource.name)" type="text" width="180" />
      <v-img
        v-else-if="pictureOf(node.value, fieldSource?.record, fieldSource?.table)"
        :src="pictureOf(node.value, fieldSource?.record, fieldSource?.table).src"
        :alt="pictureOf(node.value, fieldSource?.record, fieldSource?.table).name"
        width="160"
        height="160"
        cover
        rounded="lg"
        class="bg-surface-container-low"
      />
      <div v-else class="text-body-1">{{ shown(node.value, scope, fieldSource?.record, fieldSource?.table) }}</div>
    </div>

    <AppForm v-else-if="node.type === 'form'" :node="node" :path="path" :scope="scope" />

    <v-card v-else-if="node.type === 'totals'" flat class="pa-4">
      <div class="text-subtitle-1 mb-3">{{ value(node.label) }}</div>
      <template v-if="isLoading(queryName)">
        <v-skeleton-loader v-for="index in 3" :key="index" type="text" />
      </template>
      <div v-else-if="!rows.length" class="text-medium-emphasis text-body-2">Nothing to count yet.</div>
      <div v-for="item in rows" v-else :key="String(item.key)" class="mb-3">
        <div class="d-flex justify-space-between text-body-2">
          <span>{{ groupLabel(groupField, item) }} <span class="text-medium-emphasis">· {{ item.count }}</span></span>
          <strong>{{ totalText(item) }}</strong>
        </div>
        <v-progress-linear :model-value="(Math.abs(item.total ?? item.count) / maxTotal) * 100" color="primary" rounded height="6" />
      </div>
      <div v-if="grandTotalText && !isLoading(queryName)" class="d-flex justify-space-between text-body-2 mt-2"><span>Total</span><strong>{{ grandTotalText }}</strong></div>
    </v-card>

    <v-card v-else-if="node.type === 'chart'" flat class="pa-4">
      <div v-if="node.label" class="text-subtitle-1 mb-3">{{ value(node.label) }}</div>
      <v-skeleton-loader v-if="isLoading(queryName)" type="image" height="260" />
      <div v-else-if="!rows.length" class="text-medium-emphasis text-body-2">No data yet.</div>
      <AppChart v-else :kind="node.kind || 'bar'" :label="String(value(node.label) ?? '')" :rows="rows" :field="groupField" :measure-field="measureField" :measure="node.measure || 'count'" />
      <div v-if="grandTotalText && !isLoading(queryName)" class="d-flex justify-space-between text-body-2 mt-2"><span>Total</span><strong>{{ grandTotalText }}</strong></div>
    </v-card>

    <div v-else-if="node.type === 'progress'" class="app-progress">
      <div class="d-flex justify-space-between ga-2 text-body-2 mb-1">
        <span>{{ value(node.label) ?? "" }}</span>
        <strong>{{ percent }}%</strong>
      </div>
      <v-progress-linear :model-value="percent" color="primary" bg-color="surface-container-highest" bg-opacity="1" rounded height="12" :aria-label="String(value(node.label) ?? 'Progress')" />
    </div>

    <AppViewPart v-else-if="node.type === 'view'" :node="node" :path="path" :scope="scope" />

    <AppBoard v-else-if="node.type === 'board'" :node="node" :path="path" />
    <AppCalendar v-else-if="node.type === 'calendar'" :node="node" :path="path" />
    <AppTimeline v-else-if="node.type === 'timeline'" :node="node" :path="path" />

    <div v-else-if="node.type === 'tabs'">
      <v-tabs v-model="runtime.dialogs[path]" color="primary" class="mb-4">
        <v-tab v-for="(tab, index) in node.tabs" :key="tab.title" :value="index">{{ tab.title }}</v-tab>
      </v-tabs>
      <v-window v-model="runtime.dialogs[path]">
        <v-window-item v-for="(tab, index) in node.tabs" :key="tab.title" :value="index">
          <div class="d-flex flex-column ga-4">
            <AppNode v-for="(child, childIndex) in tab.content" :key="childIndex" :node="child" :path="`${path}/tabs/${index}/content/${childIndex}`" :scope="scope" />
          </div>
        </v-window-item>
      </v-window>
    </div>

    <v-dialog v-else-if="node.type === 'dialog'" v-model="runtime.dialogs[`dialog:${node.key}`]" max-width="560" :attach="appArea || undefined" :class="classes">
      <v-card rounded="lg" class="pa-4">
        <div v-if="node.title" class="text-h6 mb-3">{{ value(node.title) }}</div>
        <div class="d-flex flex-column ga-4">
          <AppNode v-for="(child, index) in node.content" :key="index" :node="child" :path="`${path}/content/${index}`" :scope="scope" />
        </div>
      </v-card>
    </v-dialog>
  </div>
</template>

<style scoped>
.app-node {
  display: contents;
}
.app-input {
  max-width: 360px;
}
.app-sort {
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  color: inherit;
  cursor: pointer;
}
.app-sort:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}
.app-list-search {
  max-width: 360px;
}
.app-clickable {
  cursor: pointer;
}
.app-actions-column {
  width: 1%;
}
</style>
