<script setup>
import { computed, defineAsyncComponent, h, inject, onBeforeUnmount, reactive, ref } from "vue";
import { VSkeletonLoader } from "vuetify/components/VSkeletonLoader";
import AppForm from "./AppForm.vue";
import AppSwipeRow from "./AppSwipeRow.vue";
import AppDialog from "./AppDialog.vue";
import AppEmpty from "./AppEmpty.vue";
import AppField from "./AppField.vue";
import AppPictureFailed from "./AppPictureFailed.vue";
import { groupRows } from "./appLists.js";
import AppConfirm from "./AppConfirm.vue";
import MercbotTooltip from "@/components/mercbot/MercbotTooltip.vue";
import { useShellWindowSizeClass } from "@jskit-ai/shell-web/client/composables/useShellWindowSizeClass";
import { BOUND_BOXES, FIGURE_TYPES, firstFile, headingOrder, isCalculated, progressPercent, referencedLook, wordsOf } from "@local/apps/shared";
import { FIELD_REFERENCE, ICON_PATHS, cappedText, dayText, emptyOf, groupLabel, isDay, listProblem, readProblem, recordSource, refersToRemovedField, showValue } from "./appRuntime.js";
import { appGlyph } from "./appGlyph.js";
import { APP_FORM_KEY, APP_LAYER_KEY, APP_SCREEN_KEY, NO_APP_FORM } from "./screenKeys.js";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { fileUrl } from "@/components/mercbot/filesApi.js";
import { renderAppText } from "@/components/mercbot/richText.js";
import { valueChipLook } from "./appColours.js";
import { destructive } from "./appPanes.js";
import { useTheme } from "vuetify";

// Chart.js loads only on screens that show a chart.
// While a chart's code loads, its place holds a skeleton in its shape (docs/ui-style.md, section 9), never an empty card.
const ChartLoading = { name: "AppChartLoading", render: () => h(VSkeletonLoader, { type: "image", height: 260 }) };
const AppChart = defineAsyncComponent({ loadingComponent: ChartLoading, delay: 0, loader: () => import("./AppChart.vue") });
// Boards, calendars and timelines (D-140) load only on screens that show one.
const AppBoard = defineAsyncComponent(() => import("./AppBoard.vue"));
const AppCalendar = defineAsyncComponent(() => import("./AppCalendar.vue"));
const AppTimeline = defineAsyncComponent(() => import("./AppTimeline.vue"));
// Views load only on screens that show one, and they draw AppNode themselves.
const AppViewPart = defineAsyncComponent(() => import("./AppViewPart.vue"));
// A quick-add box (D-165) loads only on screens that have one.
const AppQuickAdd = defineAsyncComponent(() => import("./AppQuickAdd.vue"));
// A box setting one stored value (`value` and `onSave`) loads only on screens that have one.
const AppSaveInput = defineAsyncComponent(() => import("./AppSaveInput.vue"));
// A box keeping a date, a yes/no or a choice in a screen value (D-334), alike.
const AppStateInput = defineAsyncComponent(() => import("./AppStateInput.vue"));
// Material 3's list and filter chips (D-167) load only on screens that show one.
const AppList = defineAsyncComponent(() => import("./AppList.vue"));
const AppChips = defineAsyncComponent(() => import("./AppChips.vue"));
// A select (D-283): a menu of a query's rows, for choosing among more than chips hold.
const AppSelect = defineAsyncComponent(() => import("./AppSelect.vue"));
// A segmented button (Material 3): one of two to five options chosen on a screen, kept in a screen value.
const AppSegmented = defineAsyncComponent(() => import("./AppSegmented.vue"));
const AppCards = defineAsyncComponent(() => import("./AppCards.vue"));
const AppGallery = defineAsyncComponent(() => import("./AppGallery.vue"));
const AppFeed = defineAsyncComponent(() => import("./AppFeed.vue"));
// The notice, header and focus parts (a finished screen's banner, record head and one focal tile) load only where used.
const AppNotice = defineAsyncComponent(() => import("./AppNotice.vue"));
// A callout and a block of code (D-334), alike.
const AppCallout = defineAsyncComponent(() => import("./AppCallout.vue"));
const AppCode = defineAsyncComponent(() => import("./AppCode.vue"));
// A timer (D-334), alike.
const AppTimer = defineAsyncComponent(() => import("./AppTimer.vue"));
const AppCalendars = defineAsyncComponent(() => import("./AppCalendars.vue"));
const AppAddressBooks = defineAsyncComponent(() => import("./AppAddressBooks.vue"));
const AppHeader = defineAsyncComponent(() => import("./AppHeader.vue"));
const AppFocus = defineAsyncComponent(() => import("./AppFocus.vue"));

// One part of an app screen (D-35): only the catalog's parts, drawn with Vuetify and the app's
// theme, restyled as the app's own CSS likes (`app-node--<type>`, and `.x-<name>` for each name in
// the part's `class`). `path` is where the part sits in the stored screen, so a button can ask the
// server to run exactly its own steps.
defineOptions({ name: "AppNode" });

const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true },
  scope: { type: Object, default: () => ({}) },
  // A table row's button names its row's item ("Got it: Milk", D-173), as a list's trailing button does.
  rowItem: { type: String, default: "" }
});

/** @type {import("../../types.js").ScreenRuntime} */
const runtime = inject(APP_SCREEN_KEY);
const classes = computed(() => [`app-node--${props.node.type}`, ...String(props.node.class || "").split(/\s+/u).filter(Boolean).map((name) => `x-${name}`)]);
/** @type {import("../../types.js").AppForm} */
const form = inject(APP_FORM_KEY, NO_APP_FORM);
/** @type {import("vue").Ref<HTMLElement | null>} Where a FAB floats: the frame's layer over the window, outside the app's area (D-168). */
const layer = inject(APP_LAYER_KEY, ref(null));
// A chip whose tone names a colour ("Orange", appColours.js) is filled with that colour's tonal pair, one naming a tone
// is coloured by it with its icon: the look a table's chip column and a list row's chip share (appColours.js chipLook).
// Without a tone, a chip of a choice field ("=data.job.status", "=row.status") takes its value's own look (D-334).
const vuetifyTheme = useTheme();
const chipPartLook = computed(() => {
  const source = recordSource(runtime, props.node.value) ?? props.scope;
  const tone = props.node.tone === undefined ? undefined : value(props.node.tone);
  return valueChipLook(tone, referencedLook(props.node.value, source.table, source.record), vuetifyTheme.current.value.dark);
});
// A text part's size on Mercbot's type scale (docs/ui-style.md, section 2): a page's title, a section's (Material 3's
// title-medium, its own style below, drawn as a heading), reading text, and small text (Material 3's body-small, its own
// style below) for a figure's label or a caption. Its `app-text--<size>` class is the size's name for the app's own CSS,
// whatever the scale's class.
const sizes = { headline: "mb-text-22", title: "", body: "mb-text-14", small: "" };
// A muted text (D-334) is the quieter on-surface-variant, at any size: a time, an aside.
const textClasses = (size = "body") => [`app-text--${size}`, sizes[size], props.node.tone === "muted" ? "app-text--muted" : ""].filter(Boolean);
// A text in Markdown (D-334) is reading text drawn by the chat's renderer, held to an app's safe subset (richText.js).
const markdownHtml = computed(() => (props.node.type === "text" && props.node.format === "markdown"
  ? renderAppText(shown(props.node.value, props.scope, fieldSource.value?.record, fieldSource.value?.table))
  : ""));
// A section's title is a heading (h2: the bar's title is the page's h1); other text runs on in its line.
const textTag = computed(() => (props.node.size === "title" ? "h2" : "span"));

const value = (setting, scope = props.scope) => runtime.evaluate(setting, scope);
// A chip whose words are empty (a record's status not set) isn't drawn: an empty pill says nothing.
const blank = (raw) => raw === undefined || raw === null || String(raw).trim() === "";
const visible = computed(() => (props.node.showIf === undefined || value(props.node.showIf) === true) &&
  !(props.node.type === "chip" && blank(value(props.node.value))));
// A grid's parts, less a field marked `hideEmpty` whose value is empty (a record page's optional rows).
const isEmptyValue = (raw) => raw === undefined || raw === null || raw === "" || (Array.isArray(raw) && !raw.length) || (typeof raw === "object" && !Array.isArray(raw) && !raw.name && !raw.path && !Object.keys(raw).length);
const gridChildren = computed(() => (props.node.content || []).map((child, index) => ({ child, index }))
  .filter(({ child }) => !(child?.type === "field" && child.hideEmpty && isEmptyValue(runtime.evaluate(child.value, props.scope)))));
const queryName = computed(() => runtime.referenced(props.node.rows));
const isLoading = (name) => Boolean(name) && runtime.loading.has(name);

// A plain field reference is shown by the field's type (dates, money, links, yes/no); a list as its words.
function shown(setting, scope = props.scope, record = null, table = null) {
  const match = FIELD_REFERENCE.exec(String(setting || ""));
  if (match && record && table) {
    const field = table.fields.find((entry) => entry.key === match[1]);
    if (field) return showValue(field, record[field.key]);
  }
  // A list (a multiple select's screen value) reads as its words: "Cats, Dogs".
  const result = wordsOf(value(setting, scope));
  if (result === undefined || result === null || result === "") return "—";
  return isDay(result) ? dayText(result) : String(result);
}

// A plain reference to a picture field shows the picture, small, where the person can open the home's files. One that
// couldn't load (`pictureFailed`, by its file's path) shows AppPictureFailed in its box instead.
const failedPictures = reactive(new Set());
const pictureFailed = (path) => failedPictures.add(path);
function pictureOf(setting, record, table) {
  const key = FIELD_REFERENCE.exec(String(setting || ""))?.[1];
  const field = key && record && table?.fields.find((entry) => entry.key === key);
  const picture = field?.type === "image" && runtime.showsPictures ? firstFile(field, record[key]) : null;
  return picture?.path ? { src: fileUrl(null, picture.path, { download: false, chat: null }), name: picture.name, path: picture.path, failed: failedPictures.has(picture.path) } : null;
}

// "=data.<query>.<field>" reads the record directly.
const fieldSource = computed(() => recordSource(runtime, props.node.value));

const rows = computed(() => (Array.isArray(runtime.data[queryName.value]) ? runtime.data[queryName.value] : []));
const columns = computed(() => (props.node.columns || []).filter((column) => !refersToRemovedField(column.value)));
// The query the part reads, as the screen defines it.
const screenQuery = computed(() => runtime.screen.data?.[queryName.value]);
// A list's paging, sorting and search (a table of a list query): a column that shows one stored field sorts by it.
const browsing = computed(() => props.node.type === "table" && Boolean(screenQuery.value?.from) && !screenQuery.value?.groupBy);
const list = computed(() => runtime.lists?.[queryName.value] || { page: 1, sort: "", search: "", total: null });
const pageSize = computed(() => screenQuery.value?.limit ?? 100);
const pages = computed(() => (list.value.total ? Math.ceil(list.value.total / pageSize.value) : 1));
// A column of figures (a number, money or date field) ends on its right edge in digits of one width, its heading too, so
// they read down the column; a chip is a status, never a figure. Worked out once for the table, however many cells ask.
const figureColumns = computed(() => {
  const fields = runtime.queryTable(queryName.value)?.fields || [];
  return new Set(columns.value.filter((column) => {
    const key = column.display === "chip" ? null : FIELD_REFERENCE.exec(String(column.value || ""))?.[1];
    const field = key && fields.find((entry) => entry.key === key);
    return Boolean(field && FIGURE_TYPES.has(field.type));
  }));
});
// A table column's chip takes its tone as the chip part does, from its words or a formula of the row, else from its
// value's own look (D-334): each chip cell's look is worked out once a change of the screen's data, however often the
// cell asks for it.
function columnLookOf(column, record) {
  const scope = rowScope(record);
  const tone = column.tone === undefined ? undefined : value(column.tone, scope);
  return valueChipLook(tone, referencedLook(column.value, scope.table, record), vuetifyTheme.current.value.dark);
}
const columnLooks = computed(() => {
  const chips = columns.value.filter((column) => column.display === "chip");
  return new Map(chips.length ? rows.value.map((record) => [record, new Map(chips.map((column) => [column, columnLookOf(column, record)]))]) : []);
});
const columnLook = (column, record) => columnLooks.value.get(record)?.get(column) ?? columnLookOf(column, record);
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
// A part closed in the pause after a key (the person left the screen) browses nothing more.
onBeforeUnmount(() => clearTimeout(searching));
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
// A number box keeps a number, and an emptied one keeps nothing (null), never a 0 the person didn't type; the screen's
// formulas and the server read that as where the value starts (appRuntime.js values, runtime.js pageValues).
const numberOf = (next) => (next === "" || next === null || next === undefined ? null : Number(next));
const inputValue = computed({
  get: () => runtime.state?.[stateName.value],
  set: (next) => {
    if (runtime.state) runtime.state[stateName.value] = props.node.inputType === "number" ? numberOf(next) : (next ?? "");
  }
});

// A button's emphasis as Material 3's button styles: filled, tonal and text; a button that says none is text. Filled is in
// primary; tonal in secondary, which JSKIT's material layer draws as Material 3's tonal button, secondary-container with
// on-secondary-container (Vuetify's own colour, primary, would make it primary-container).
const BUTTON_VARIANTS = { primary: "flat", secondary: "tonal", subtle: "text" };
const BUTTON_COLOURS = { primary: "primary", secondary: "secondary" };

// A button with `confirm` (D-140) asks "Are you sure?" in its own words first, in Material 3's basic dialog (AppConfirm),
// its confirmation in error when the steps put a record away. While its steps run the button pressed is pending
// (v-pending): it keeps the keyboard's place and takes no second press, and nothing else fades or stops, as a disabled
// one would for the moment the steps take.
const confirming = ref(false);
const pressing = ref(false);
const pressButton = () => (props.node.confirm ? (confirming.value = true) : press());
async function press() {
  const steps = `${props.path}/do`;
  pressing.value = true;
  try {
    if (form !== NO_APP_FORM) return await form.submit(steps);
    return await runtime.run(steps, { row: sentRow(props.scope) });
  } finally {
    pressing.value = false;
  }
}
// What a row's steps are sent with: a record's id, or a script's row itself (D-166), whose fields only its scripts take.
const sentRow = (scope) => (!scope?.record ? null : scope.table === null ? scope.record : (scope.record.id ?? null));
const rowSent = (record) => sentRow(rowScope(record));
const openRow = (record) => props.node.onRowClick && runtime.run(`${props.path}/onRowClick`, { row: rowSent(record) });

// A table with no rows says so with an icon (D-167): why it can't show, else nothing matched its own search or the
// screen's search and filters (which it offers to clear), else its own `empty`.
const emptyState = computed(() => {
  if (!listProblem(runtime.attention[queryName.value]) && list.value.search) return { icon: "$searchOff", text: "Nothing matches that search.", clear: "search" };
  return emptyOf(runtime, queryName.value, props.node.empty);
});

// Totals or a chart with no groups: why, when its read was refused or failed (D-220), else that there's nothing yet.
const totalsRead = computed(() => readProblem(runtime, queryName.value));
// Empty totals' icon (Material 3's empty state, as a list's): money for totals of money, else a leaderboard of counts.
const totalsIcon = computed(() => (measureField.value?.type === "money" ? ICON_PATHS.money : appGlyph("leaderboard")));

// A list's headings (D-165): the rows under each value of its `groupBy`, shown by the field's type when it's one field,
// and a date's bands in their own order (headingOrder).
const groups = computed(() => {
  if (!props.node.groupBy) return [{ heading: null, rows: rows.value }];
  return groupRows(rows.value, (record) => {
    const heading = shown(props.node.groupBy, rowScope(record), record, rowScope(record).table);
    return heading === "—" ? "" : heading;
  }, headingOrder(props.node.groupBy));
});
// A row's swipe (D-165), also its button for a mouse or keyboard: its steps on the row, then its label with Undo for
// 5 seconds, which runs its undo steps on the same row.
const rowButtons = computed(() => Boolean(props.node.rowActions?.length || props.node.swipe));
// A table row's action with an icon, in a compact window: an icon button named with its row, its label its tooltip, as a
// swipe's button is, so the actions pinned at the table's end stay narrow (UI pass).
const { isCompact } = useShellWindowSizeClass();
const rowIconButton = computed(() => Boolean(props.rowItem) && isCompact.value && Boolean(ICON_PATHS[props.node.icon]));
// A row's buttons are named with its item, its first column's words ("Got it: Milk", D-173), so a screen reader hears
// which row's, as a list's are.
const rowName = (record) => {
  const first = columns.value[0];
  const name = first ? shown(first.value, rowScope(record), record, rowScope(record).table) : "";
  return name === "—" ? "" : name;
};
const rowAction = (label, record) => (rowName(record) ? `${label}: ${rowName(record)}` : label);
// Its button is an icon button named by its label, with it as its tooltip, at every width (Material 3's row actions are
// trailing icon buttons); a swipe without an icon keeps its label as words.
const swipeIcon = computed(() => ICON_PATHS[props.node.swipe?.icon] || null);
const undo = reactive({ open: false, row: null });
// While its steps run, the swiped row's button is pending (v-pending, not disabled) and the row takes no second swipe.
const swiping = reactive(new Set());
async function swipeRow(record) {
  const key = JSON.stringify(rowSent(record));
  if (swiping.has(key)) return;
  swiping.add(key);
  try {
    if (await runtime.run(`${props.path}/swipe/do`, { row: rowSent(record) })) Object.assign(undo, { open: true, row: rowSent(record) });
  } finally {
    swiping.delete(key);
  }
}
const swipePending = (record) => swiping.has(JSON.stringify(rowSent(record)));
// A search box is Material 3's search bar: an input whose icon is search, and a table's own search.
const searchBar = { variant: "solo", flat: true, rounded: "pill", bgColor: "surface-container-high", singleLine: true, hideDetails: true, clearable: true, prependInnerIcon: "$search", class: "app-search" };
function undoSwipe() {
  undo.open = false;
  runtime.run(`${props.path}/swipe/undo`, { row: undo.row });
}
</script>

<template>
  <!-- display: contents — the wrapper only marks where the part sits, for Point and ask. -->
  <div v-if="visible" class="app-node" :class="classes" :data-app-path="path" :data-app-type="node.type" :data-app-label="String(value(node.label) ?? value(node.value) ?? '')">
    <div v-if="node.type === 'row'" class="app-row d-flex align-center flex-wrap ga-3">
      <!-- A toolbar: its fields keep a width they read at and the row wraps first (a search box takes its own line on a
           phone), never a search squeezed to "Se…". -->
      <AppNode v-for="(child, index) in node.content" :key="index" :node="child" :path="`${path}/content/${index}`" :scope="scope" />
    </div>

    <v-row v-else-if="node.type === 'grid'" dense>
      <!-- A record page's rows that say nothing are left out (D-177, amended): no wall of "Not set". -->
      <v-col v-for="{ child, index } in gridChildren" :key="index" cols="12" :md="12 / (node.columns || 1)">
        <AppNode :node="child" :path="`${path}/content/${index}`" :scope="scope" />
      </v-col>
    </v-row>

    <template v-else-if="node.type === 'text'">
      <v-skeleton-loader v-if="fieldSource && isLoading(fieldSource.name)" type="heading" width="240" />
      <!-- eslint-disable-next-line vue/no-v-html -- markdown-it escapes raw HTML (html: false) and links only https, mailto and tel -->
      <div v-else-if="node.format === 'markdown'" :class="['app-markdown', ...textClasses(node.size === 'small' ? 'small' : 'body')]" v-html="markdownHtml" />
      <!-- A section's title is a heading (h2: the bar's title is the page's h1), and its icon, when it has one, sits
           plainly beside its words in the primary colour, as Material 3's section headers: never on a tinted tile. -->
      <component :is="textTag" v-else-if="node.icon && ICON_PATHS[node.icon]" class="app-heading" :class="textClasses(node.size)">
        <v-icon :icon="ICON_PATHS[node.icon]" size="24" class="app-heading__icon" aria-hidden="true" />
        <span>{{ shown(node.value, scope, fieldSource?.record, fieldSource?.table) }}</span>
      </component>
      <component :is="textTag" v-else :class="textClasses(node.size)">{{ shown(node.value, scope, fieldSource?.record, fieldSource?.table) }}</component>
    </template>

    <v-chip
      v-else-if="node.type === 'chip'"
      :color="chipPartLook.color"
      :style="chipPartLook.style"
      :prepend-icon="chipPartLook.icon"
      :variant="chipPartLook.variant"
    >
      {{ value(node.value) }}
    </v-chip>

    <v-spacer v-else-if="node.type === 'spacer'" />

    <template v-else-if="node.type === 'button'">
      <MercbotTooltip v-if="rowIconButton" :text="String(value(node.label) ?? '')">
        <template #default="{ props: tip }">
          <v-btn
            v-bind="tip"
            variant="text"
            size="small"
            :icon="ICON_PATHS[node.icon]"
            :disabled="value(node.disabled) === true"
            v-pending="pressing"
            :aria-label="`${value(node.label)}: ${rowItem}`"
            @click.stop="pressButton()"
          />
        </template>
      </MercbotTooltip>
      <v-btn
        v-else
        :color="BUTTON_COLOURS[node.emphasis]"
        :variant="BUTTON_VARIANTS[node.emphasis] || 'text'"
        :prepend-icon="ICON_PATHS[node.icon]"
        :disabled="value(node.disabled) === true"
        v-pending="pressing || form.waitingFor.value === `${path}/do`"
        :aria-label="rowItem ? `${value(node.label)}: ${rowItem}` : undefined"
        @click.stop="pressButton()"
      >
        {{ form.waitingFor.value === `${path}/do` ? "Waiting for the file…" : value(node.label) }}
      </v-btn>
      <AppConfirm
        v-if="node.confirm"
        v-model="confirming"
        :title="String(value(node.confirm) ?? '')"
        :confirm-label="String(value(node.label) ?? 'OK')"
        :danger="destructive(node.do)"
        @confirm="press()"
      />
    </template>

    <AppSaveInput v-else-if="node.type === 'input' && node.onSave" :node="node" :path="path" />
    <AppQuickAdd v-else-if="node.type === 'input' && node.onEnter" :node="node" :path="path" />
    <AppStateInput v-else-if="node.type === 'input' && BOUND_BOXES[node.inputType]" :node="node" :path="path" :scope="scope" />

    <div v-else-if="node.type === 'input' && node.icon === 'search'" role="search" class="app-search-bar">
      <v-text-field v-model="inputValue" v-bind="searchBar" :label="value(node.label)" type="search" />
    </div>

    <v-text-field
      v-else-if="node.type === 'input'"
      v-model="inputValue"
      :label="value(node.label)"
      :type="node.inputType || 'text'"
      :prepend-inner-icon="ICON_PATHS[node.icon]"
      :hint="node.hint || undefined"
      :persistent-hint="Boolean(node.hint)"
      :suffix="node.suffix || undefined"
      density="comfortable"
      variant="outlined"
      :hide-details="!node.hint"
      clearable
      class="app-input"
    />

    <v-card v-else-if="node.type === 'table'" flat>
      <div v-if="browsing && node.search" role="search" class="app-search-bar mb-2">
        <v-text-field
          :model-value="list.search"
          v-bind="searchBar"
          :label="typeof node.search === 'string' ? node.search : 'Search'"
          type="search"
          class="app-list-search"
          @update:model-value="searchFor"
        />
      </div>
      <v-table hover class="app-table">
        <thead>
          <tr>
            <th v-for="column in columns" :key="column.label" :class="{ 'app-table__figure': figureColumns.has(column) }" :aria-sort="sortMark(column) === '▲' ? 'ascending' : sortMark(column) === '▼' ? 'descending' : undefined">
              <button v-if="sortKeyOf(column)" type="button" class="app-sort" @click="sortBy(column)">{{ column.label }} <span aria-hidden="true">{{ sortMark(column) }}</span></button>
              <template v-else>{{ column.label }}</template>
            </th>
            <th v-if="rowButtons" class="text-right app-actions-column" />
          </tr>
        </thead>
        <tbody v-if="isLoading(queryName)">
          <tr v-for="index in 4" :key="index">
            <td v-for="column in columns" :key="column.label"><v-skeleton-loader type="text" /></td>
            <td v-if="rowButtons" />
          </tr>
        </tbody>
        <tbody v-else>
          <template v-for="group in groups" :key="group.heading ?? ''">
            <tr v-if="group.heading !== null" class="app-list-heading">
              <th :colspan="columns.length + (rowButtons ? 1 : 0)" scope="colgroup" class="app-subheader">{{ group.heading }}</th>
            </tr>
            <!-- A row that opens its record takes focus, and Enter opens it, as a list's item does. -->
            <AppSwipeRow
              v-for="(record, rowIndex) in group.rows"
              :key="record.id ?? rowIndex"
              :swipes="Boolean(node.swipe)"
              :class="{ 'app-clickable': node.onRowClick }"
              :tabindex="node.onRowClick ? 0 : undefined"
              @click="openRow(record)"
              @keydown.enter.self="openRow(record)"
              @swipe="swipeRow(record)"
            >
              <td v-for="column in columns" :key="column.label" :class="{ 'app-table__figure': figureColumns.has(column) }">
                <AppPictureFailed
                  v-if="pictureOf(column.value, record, rowScope(record).table)?.failed"
                  :name="pictureOf(column.value, record, rowScope(record).table).name"
                  :size="40"
                />
                <v-img
                  v-else-if="pictureOf(column.value, record, rowScope(record).table)"
                  :src="pictureOf(column.value, record, rowScope(record).table).src"
                  :alt="pictureOf(column.value, record, rowScope(record).table).name"
                  width="40"
                  height="40"
                  cover
                  rounded="lg"
                  class="bg-surface-container-low"
                  @error="pictureFailed(pictureOf(column.value, record, rowScope(record).table).path)"
                />
                <v-chip
                  v-else-if="column.display === 'chip' && !blank(value(column.value, rowScope(record)))"
                  :color="columnLook(column, record).color"
                  :style="columnLook(column, record).style"
                  :prepend-icon="columnLook(column, record).icon"
                  :variant="columnLook(column, record).variant"
                >
                  {{ shown(column.value, rowScope(record), record, rowScope(record).table) }}
                </v-chip>
                <template v-else>{{ shown(column.value, rowScope(record), record, rowScope(record).table) }}</template>
              </td>
              <td v-if="rowButtons" class="app-actions-cell text-right text-no-wrap">
                <MercbotTooltip v-if="node.swipe && swipeIcon" :text="node.swipe.label">
                  <template #default="{ props: tip }">
                    <v-btn
                      v-bind="tip"
                      variant="text"
                      size="small"
                      :icon="swipeIcon"
                      :aria-label="rowAction(node.swipe.label, record)"
                      v-pending="swipePending(record)"
                      class="app-swipe-button"
                      @click.stop="swipeRow(record)"
                    />
                  </template>
                </MercbotTooltip>
                <v-btn v-else-if="node.swipe" variant="text" :aria-label="rowAction(node.swipe.label, record)" v-pending="swipePending(record)" class="app-swipe-button" @click.stop="swipeRow(record)">
                  {{ node.swipe.label }}
                </v-btn>
                <AppNode v-for="(action, index) in node.rowActions" :key="index" :node="action" :path="`${path}/rowActions/${index}`" :scope="rowScope(record)" :row-item="rowName(record)" />
              </td>
            </AppSwipeRow>
          </template>
        </tbody>
      </v-table>
      <!-- Its empty state (D-167): an icon and the table's own words, under the table in the width the person sees, never
           in a cell as wide as its columns scroll. -->
      <AppEmpty
        v-if="!isLoading(queryName) && !rows.length"
        :icon="emptyState.icon"
        :text="emptyState.text"
        :action="emptyState.clear === 'search' ? 'Clear search' : emptyState.clear ? 'Clear filters' : ''"
        @act="emptyState.clear === 'search' ? runtime.browse(queryName, { search: '' }) : runtime.clearFilters(queryName)"
      />
      <!-- A grouped query answers its soonest or largest groups only (D-164): past them, the list says so, never silently. -->
      <p v-if="list.capped" class="mb-text-12 text-on-surface-variant mt-2 mb-0">{{ cappedText(screenQuery) }}</p>
      <div v-if="browsing && pages > 1" class="d-flex align-center justify-end ga-2 mt-2">
        <span class="text-on-surface-variant">{{ (list.page - 1) * pageSize + 1 }}–{{ Math.min(list.page * pageSize, list.total) }} of {{ list.total }}</span>
        <v-btn icon="$chevronLeft" size="small" variant="text" aria-label="Previous page" :disabled="list.page <= 1" @click="runtime.browse(queryName, { page: list.page - 1 })" />
        <v-btn icon="$chevronRight" size="small" variant="text" aria-label="Next page" :disabled="list.page >= pages" @click="runtime.browse(queryName, { page: list.page + 1 })" />
      </div>
      <!-- Above a phone's navigation bar and a FAB, as AppList's Undo is. -->
      <v-snackbar v-if="node.swipe" v-model="undo.open" timeout="5000" class="app-snackbar" :style="{ marginBottom: 'calc(8px + var(--app-snackbar-bottom, 0px))' }">
        {{ node.swipe.label }}
        <template v-if="node.swipe.undo" #actions>
          <v-btn variant="text" @click="undoSwipe">Undo</v-btn>
        </template>
      </v-snackbar>
    </v-card>

    <AppField v-else-if="node.type === 'field'" :node="node" :scope="scope" />

    <AppForm v-else-if="node.type === 'form'" :node="node" :path="path" :scope="scope" />

    <!-- A region named by its label, so a screen reader finds it among a screen's parts. -->
    <v-card v-else-if="node.type === 'totals'" flat class="pa-4" role="region" :aria-label="String(value(node.label) || 'Totals')">
      <div class="mb-3">{{ value(node.label) }}</div>
      <template v-if="isLoading(queryName)">
        <v-skeleton-loader v-for="index in 3" :key="index" type="text" />
      </template>
      <AppEmpty v-else-if="!rows.length" :icon="totalsRead?.icon || totalsIcon" :text="totalsRead?.text || value(node.empty) || 'Nothing to count yet.'" />
      <div v-for="item in rows" v-else :key="String(item.key)" class="mb-3">
        <div class="d-flex justify-space-between">
          <span>{{ groupLabel(groupField, item) }} <span class="text-on-surface-variant">· {{ item.count }}</span></span>
          <strong>{{ totalText(item) }}</strong>
        </div>
        <!-- Material 3's linear indicator: a 4px track with rounded ends, as the progress part's. -->
        <v-progress-linear :model-value="(Math.abs(item.total ?? item.count) / maxTotal) * 100" color="primary" rounded height="4" />
      </div>
      <!-- Totals answer their 100 largest groups (a period's newest) only (D-164, amended 2026-12-12): past them, they say so. -->
      <p v-if="list.capped && rows.length && !isLoading(queryName)" class="mb-text-12 text-on-surface-variant mt-2 mb-0">{{ cappedText(screenQuery) }}</p>
      <div v-if="grandTotalText && !isLoading(queryName)" class="d-flex justify-space-between mt-2"><span>Total</span><strong>{{ grandTotalText }}</strong></div>
    </v-card>

    <v-card v-else-if="node.type === 'chart'" flat class="pa-4">
      <div v-if="node.label" class="mb-3">{{ value(node.label) }}</div>
      <v-skeleton-loader v-if="isLoading(queryName)" type="image" height="260" />
      <AppEmpty v-else-if="!rows.length" :icon="totalsRead?.icon || ICON_PATHS.chart" :text="totalsRead?.text || value(node.empty) || 'No data yet.'" />
      <AppChart v-else :kind="node.kind || 'bar'" :label="String(value(node.label) ?? '')" :rows="rows" :field="groupField" :measure-field="measureField" :measure="node.measure || 'count'" />
      <p v-if="list.capped && rows.length && !isLoading(queryName)" class="mb-text-12 text-on-surface-variant mt-2 mb-0">{{ cappedText(screenQuery) }}</p>
      <div v-if="grandTotalText && !isLoading(queryName)" class="d-flex justify-space-between mt-2"><span>Total</span><strong>{{ grandTotalText }}</strong></div>
    </v-card>

    <div v-else-if="node.type === 'progress'" class="app-progress">
      <div class="d-flex justify-space-between ga-2 mb-1">
        <span>{{ value(node.label) ?? "" }}</span>
        <strong>{{ percent }}%</strong>
      </div>
      <!-- Material 3's linear indicator: a 4px track with rounded ends. -->
      <v-progress-linear :model-value="percent" color="primary" bg-color="surface-container-highest" bg-opacity="1" rounded height="4" :aria-label="String(value(node.label) ?? 'Progress')" />
    </div>

    <AppViewPart v-else-if="node.type === 'view'" :node="node" :path="path" :scope="scope" />

    <AppBoard v-else-if="node.type === 'board'" :node="node" :path="path" />
    <AppCalendar v-else-if="node.type === 'calendar'" :node="node" :path="path" />
    <AppTimeline v-else-if="node.type === 'timeline'" :node="node" :path="path" />

    <div v-else-if="node.type === 'tabs'">
      <!-- On a phone, four tabs or fewer are Material 3's fixed tabs, sharing the window's width equally. -->
      <v-tabs v-model="runtime.dialogs[path]" color="primary" :grow="isCompact && node.tabs.length <= 4" class="mb-4">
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

    <AppDialog v-else-if="node.type === 'dialog'" :node="node" :path="path" :scope="scope" :class="classes" />

    <AppList v-else-if="node.type === 'list'" :node="node" :path="path" />
    <AppCards v-else-if="node.type === 'cards'" :node="node" :path="path" />
    <AppGallery v-else-if="node.type === 'gallery'" :node="node" :path="path" />
    <AppFeed v-else-if="node.type === 'feed'" :node="node" :path="path" />
    <AppChips v-else-if="node.type === 'chips'" :node="node" :path="path" />
    <AppSelect v-else-if="node.type === 'select'" :node="node" :path="path" />
    <AppSegmented v-else-if="node.type === 'segmented'" :node="node" :path="path" />
    <AppNotice v-else-if="node.type === 'notice'" :node="node" :scope="scope" />
    <AppCallout v-else-if="node.type === 'callout'" :node="node" :path="path" :scope="scope" />
    <AppCode v-else-if="node.type === 'code'" :node="node" :scope="scope" />
    <AppTimer v-else-if="node.type === 'timer'" :node="node" :scope="scope" />
    <AppCalendars v-else-if="node.type === 'calendars'" :node="node" :path="path" />
    <AppAddressBooks v-else-if="node.type === 'address_books'" :node="node" :path="path" />
    <AppHeader v-else-if="node.type === 'header'" :node="node" :scope="scope" />
    <AppFocus v-else-if="node.type === 'focus'" :node="node" :scope="scope" />

    <!-- A FAB (D-167): the screen's one main action, an extended FAB at the bottom right of the window, clear of a phone's
         bottom bar, in the frame's layer outside the app's area (D-168). -->
    <Teleport v-else-if="node.type === 'fab'" :to="layer" :disabled="!layer">
      <div class="app-fab">
        <v-fab
          extended
          color="primary-container"
          :prepend-icon="ICON_PATHS[node.icon] || '$add'"
          :text="String(value(node.label) ?? '')"
          v-pending="pressing"
          @click="pressButton()"
        />
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.app-node {
  display: contents;
}
/* A button keeps its own width (Material 3's buttons hug their label): the wrapper is no box, so in a column (a
   dialog's body, a screen's parts, a tab) the button is the column's own item, which would stretch it across. In a row
   it sits as the row aligns its items. */
.app-node--button > .v-btn {
  align-self: flex-start;
}
.app-row > .app-node--button > .v-btn {
  align-self: auto;
}
.app-input {
  max-width: 360px;
}
/* A hint wraps and is never cut off (Material 3's body-small, 12/16): Vuetify's 12px lines in a box that hides what
   overflows it lost the foot of a second line. */
.app-input :deep(.v-messages__message) {
  line-height: 16px;
}
.app-input :deep(.v-input__details) {
  overflow: visible;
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
/* Material 3's search bar: 56dp, a full pill on surface-container-high, its search icon leading, up to 720dp wide. */
.app-search-bar {
  max-width: 720px;
}
.app-search-bar :deep(.v-field) {
  min-height: 56px;
}
/* Material 3's title-small subheader, as a list's (AppList.vue), and title-medium for a section's title. */
.app-subheader {
  font-size: 14px;
  line-height: 20px;
  font-weight: 600;
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-text--title {
  font-size: 16px;
  line-height: 24px;
  font-weight: 600;
  margin: 0;
}
.app-text--small {
  font-size: 12px;
  line-height: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-text--muted {
  color: rgb(var(--v-theme-on-surface-variant));
}
/* Markdown's paragraphs and lists keep the reading text's rhythm: 8px between blocks, none after the last. */
.app-markdown :deep(:is(p, ul, ol, pre)) {
  margin: 0 0 8px;
}
.app-markdown :deep(:is(p, ul, ol, pre):last-child) {
  margin-bottom: 0;
}
.app-markdown :deep(:is(ul, ol)) {
  padding-left: 24px;
}
.app-markdown :deep(a) {
  color: rgb(var(--v-theme-primary));
}
.app-markdown :deep(:not(pre) > code) {
  padding: 1px 4px;
  border-radius: 4px;
  background: rgb(var(--v-theme-surface-container-high));
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "DejaVu Sans Mono", monospace;
  font-size: 0.9em;
}
.app-heading {
  display: inline-flex;
  align-items: center;
  gap: 12px;
}
.app-heading__icon {
  color: rgb(var(--v-theme-primary));
}
.app-clickable {
  cursor: pointer;
}
.app-clickable:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: -2px;
}
.app-actions-column {
  width: 1%;
}
.app-table__figure {
  text-align: end;
  font-variant-numeric: tabular-nums;
}
/* A table in a compact window (a record's lines: date, category, what, amount, Edit, Remove): each cell keeps its words
   on one line rather than wrapping them word by word, the table scrolls sideways in its own box, and its row actions stay
   pinned at its end, on the table's surface, so Edit and Remove are always in reach (UI pass). */
@media (max-width: 599px) {
  .app-table td,
  .app-table th {
    white-space: nowrap;
  }
  .app-table .app-actions-cell,
  .app-table .app-actions-column {
    position: sticky;
    right: 0;
    z-index: 1;
    background: rgb(var(--v-theme-surface));
  }
}
/* A toolbar row's fields: a search box takes at least 280px and a field 160px, growing into the line; past that the
   row wraps, so on a phone the search has its own line. */
.app-row > .app-node > .app-search-bar {
  flex: 1 1 280px;
}
.app-row > .app-node > :is(.app-input, .app-quick-add) {
  flex: 1 1 160px;
  min-width: 160px;
}
.app-fab {
  position: fixed;
  right: calc(16px + var(--app-fab-right, 0px));
  bottom: calc(16px + var(--app-fab-bottom, 0px) + env(safe-area-inset-bottom));
  z-index: 4;
}
.app-list-heading th {
  height: 32px;
  background: rgb(var(--v-theme-surface-container-low));
}
</style>
