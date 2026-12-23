<script setup>
import { computed, onMounted, reactive, ref, watch } from "vue";
import SelectField from "@jskit-ai/http-web/client/components/SelectField";
import MercbotDialogFrame from "../mercbot/MercbotDialogFrame.vue";
import MercbotPill from "../mercbot/MercbotPill.vue";
import { useCurrencySource } from "@local/apps/shared";
import { appsApi, errorText } from "./appsApi.js";
import { actorName, changedBy, showValue, whenText as when } from "./appRuntime.js";

// The audit trail (D-35): who changed what, where, and each field's old → new value. The same
// list serves the whole home, one app (`app`) or one table (`table`).
const props = defineProps({
  app: { type: String, default: "" },
  table: { type: String, default: "" },
  compact: { type: Boolean, default: false }
});

const events = ref([]);
const tables = ref([]);
const apps = ref([]);
const listsLoading = ref(true);
const loading = ref(true);
const more = ref(false);
const filterTable = ref(props.table || null);
const filterApp = ref(props.app || null);
const filterActor = ref(null);
const filterFrom = ref("");
const filterTo = ref("");
const actors = ref([]);
// Who lists the first 1,000 people and bots the server finds (auditReads.js actorsListed); past them it says so.
const actorsNote = ref("");

const liveTables = computed(() => tables.value.filter((table) => !table.obsolete));
const tableById = computed(() => new Map(tables.value.map((table) => [table.id, table])));
const appById = computed(() => new Map(apps.value.map((app) => [app.id, app])));

// A read that failed says so; a newer read wins, so an earlier filter's answer never shows over the last one's.
const problem = ref("");
let reads = 0;
// The Who filter's people, which the server finds one statement per person: asked for once, with the first read that
// shows the filters, and kept as the filters change; an app's details (compact) shows no filters and never asks.
let actorsAsked = false;
// The tables and apps the filters and the lines name: asked for with the first changes, which show once they're in.
let listsRead = Promise.resolve();
async function load(before = null) {
  const turn = ++reads;
  loading.value = true;
  problem.value = "";
  const askActors = !props.compact && !before && !actorsAsked;
  try {
    const { events: page, more: older, actors: people, actorsMore, currency } = await appsApi.activity({
      table: filterTable.value, app: filterApp.value, actor: filterActor.value, from: filterFrom.value, to: filterTo.value, before, actors: askActors ? "1" : undefined
    });
    if (askActors) actorsAsked = true;
    if (people) actors.value = people.map((person) => ({ ...person, title: actorName(person) }));
    if (people) actorsNote.value = actorsMore ? "Who lists the first 1,000 people and bots who changed something." : "";
    await listsRead;
    if (turn !== reads) return;
    // The changes' money shows in the home's currency, which the read says (bare while the home has none).
    useCurrencySource(() => currency || null);
    events.value = before ? [...events.value, ...page] : page;
    // The server reads one past its page, so it says whether older changes follow.
    more.value = Boolean(older);
  } catch (error) {
    // A refusal says why in the server's words (D-220).
    if (turn === reads) problem.value = errorText(error, "The changes couldn't load. Try again.");
  } finally {
    if (turn === reads) loading.value = false;
  }
}

onMounted(() => {
  listsRead = Promise.all([appsApi.tables({ brief: true }).catch(() => ({ tables: [] })), appsApi.list().catch(() => ({ apps: [] }))]).then(([tableList, appList]) => {
    tables.value = tableList.tables;
    apps.value = appList.apps;
    listsLoading.value = false;
  });
  load();
});
watch([filterTable, filterApp, filterActor, filterFrom, filterTo], () => load());

// With a filter of the person's own on, nothing found is nothing matching it, which offers to clear the filters; the
// filters an app's or a table's own trail comes with aren't the person's. A phone's Filters button counts them.
const filterCount = computed(() => [
  filterTable.value && filterTable.value !== (props.table || null),
  filterApp.value && filterApp.value !== (props.app || null),
  filterActor.value,
  filterFrom.value,
  filterTo.value
].filter(Boolean).length);
const filtered = computed(() => filterCount.value > 0);
const emptyText = computed(() => (filtered.value ? "No changes match these filters." : "No changes yet."));
function clearFilters() {
  filterTable.value = props.table || null;
  filterApp.value = props.app || null;
  filterActor.value = null;
  filterFrom.value = "";
  filterTo.value = "";
}

// A phone's filters (under 600px, the 599px rule below): one Filters button opening a sheet of the same five fields,
// filled in there and applied together with Apply, so the list is read once with all of them; closed without Apply,
// the filters stay as they were. Clear is Clear filters.
const filtersOpen = ref(false);
const draft = reactive({ table: null, app: null, actor: null, from: "", to: "" });
function openFilters() {
  Object.assign(draft, { table: filterTable.value, app: filterApp.value, actor: filterActor.value, from: filterFrom.value, to: filterTo.value });
  filtersOpen.value = true;
}
function applyFilters() {
  filterTable.value = draft.table;
  filterApp.value = draft.app;
  filterActor.value = draft.actor;
  filterFrom.value = draft.from;
  filterTo.value = draft.to;
  filtersOpen.value = false;
}
function clearFromSheet() {
  clearFilters();
  filtersOpen.value = false;
}

// Who made it, and for a script's change the app it came through, after what they did (changedBy).
const who = (event) => changedBy(event).who;
const through = (event) => changedBy(event).through;

function where(event) {
  const via = event.via || {};
  const app = appById.value.get(via.appId);
  if (via.kind === "screen") return `${app?.name || "An app"} › ${via.screen}`;
  if (via.kind === "data") return "My data";
  if (via.kind === "import") return `Import of ${via.file || "a file"}`;
  if (via.kind === "chat") return "Chat";
  if (via.kind === "watch") return "A watch";
  if (via.kind === "task") return "A task from a button";
  if (via.kind === "public") return `${app?.name || "An app"} › public form`;
  if (via.kind === "app") return app?.name || "Apps";
  if (via.kind === "schema") return "Tables";
  if (via.kind === "settings") return "Settings";
  return "";
}

const recordLabel = (event) => {
  const table = tableById.value.get(event.tableId);
  return table ? `${table.label} #${event.recordId}` : `#${event.recordId}`;
};

// Field changes, named by their current labels; removed fields say so.
function changes(event) {
  const table = tableById.value.get(event.tableId);
  return Object.entries(event.changes || {}).map(([fieldId, pair]) => {
    const field = table?.fields.find((entry) => entry.id === fieldId);
    const [before, after] = Array.isArray(pair) ? pair : [undefined, pair];
    const label = field ? `${field.label}${field.obsolete ? " (removed)" : ""}` : "A field";
    const show = (value) => (field?.type === "link" ? (value ? `#${value}` : "—") : showValue(field, value));
    return { id: fieldId, label, before: show(before), after: show(after) };
  });
}

// A field a change names, by its label as the table has it now, else (a field since removed) by its key.
const fieldName = (event, change) => tableById.value.get(event.tableId)?.fields.find((field) => field.id === change.id)?.label || change.key;

function summary(event) {
  const c = event.changes || {};
  if (event.action === "create") return `added ${recordLabel(event)}`;
  if (event.action === "update") return `changed ${recordLabel(event)}`;
  if (event.action === "obsolete") return `marked ${recordLabel(event)} obsolete`;
  if (event.action === "restore") return `restored ${recordLabel(event)}`;
  if (c.createdTable) return `created the table ${c.createdTable.label || c.createdTable.key}`;
  if (c.addedField) return `added the field ${fieldName(event, c.addedField)} to ${tableById.value.get(event.tableId)?.label || "a table"}`;
  if (c.changedFormula) return `changed how ${fieldName(event, c.changedFormula)} is calculated`;
  if (c.renamedField) return `renamed ${c.renamedField.from?.label} to ${c.renamedField.to?.label || c.renamedField.to?.key}`;
  if (c.removedField) return `removed the field ${c.removedField.label || ""}`;
  // A table everyone shared, made each person's own by its app's update (D-145).
  if (c.madePersonal) return `made ${c.madePersonal.table || tableById.value.get(event.tableId)?.label || "a table"} each person's own`;
  if (c.createdApp) return `created the app ${c.createdApp.name}`;
  if (c.publishedVersion) return `published version ${c.publishedVersion.number}${c.publishedVersion.summary ? `: ${c.publishedVersion.summary}` : ""}`;
  if (c.builder) return `made ${c.builder.name} the Builder`;
  // An app that takes the bot its template now comes with (D-148), and apps removed and brought back (D-149), views too.
  if (c.appBot) return `gave ${c.appBot.app} its bot: ${c.appBot.app} now comes with ${c.appBot.bot}`;
  // An app proposed to BotApps (D-300): the line ends with the link to the proposal (proposalOf).
  if (c.proposed) return "proposed it to BotApps:";
  if (c.removedApp) return `removed the app ${c.removedApp.name}`;
  if (c.broughtBackApp) return `brought back the app ${c.broughtBackApp.name}${c.broughtBackApp.was ? ` (it was ${c.broughtBackApp.was})` : ""}`;
  if (c.retiredView) return `retired the view ${c.retiredView.name}`;
  if (c.broughtBackView) return `brought back the view ${c.broughtBackView.name}${c.broughtBackView.was ? ` (it was ${c.broughtBackView.was})` : ""}`;
  // Sending without a button press (D-137): switched on or off, and each send.
  if (c.sending) return `set what ${c.sending.name} sends by itself: ${[c.sending.notify && "notices", c.sending.email && "email"].filter(Boolean).join(" and ") || "nothing"}`;
  if (c.sent) return c.sent.kind === "email" ? `${c.sent.logged ? "logged (not sent, in this copy) " : "sent "}the email "${c.sent.subject}" from ${c.sent.app}` : `notified ${c.sent.to} ${c.sent.to === 1 ? "person" : "people"} from ${c.sent.app}`;
  if (c.publicApp) return c.publicApp.on ? `made ${c.publicApp.name} public` : `made ${c.publicApp.name} internal again`;
  // An account taken away with the person who connected it, when they're no longer in the home (D-111).
  if (c.departedAccount) {
    const account = c.departedAccount.account ? ` ${c.departedAccount.account}` : "";
    return `removed ${c.departedAccount.app}${account}, which ${c.departedAccount.person} connected, as they're no longer in the home`;
  }
  if (c.unlinkedCopy) return `unlinked this copy of Mercbot (“${c.unlinkedCopy.name}”) from ${c.unlinkedCopy.hub}`;
  return event.action;
}
// Where a proposal to BotApps can be followed, and its number: only a secure address is linked.
function proposalOf(event) {
  const proposed = event.changes?.proposed;
  return proposed && /^https:\/\//u.test(String(proposed.url || "")) ? { url: proposed.url, label: `#${proposed.number} on GitHub` } : null;
}
const showChanges = (event) => ["create", "update"].includes(event.action);
</script>

<template>
  <div class="d-flex flex-column ga-3">
    <template v-if="!compact">
      <!-- A computer's filters: a group named Filters, as the phone's sheet is. -->
      <div class="activity-filters" role="group" aria-label="Filters">
        <SelectField v-model="filterTable" :items="liveTables" :loading="listsLoading" item-title="label" item-value="id" label="Table" clearable density="compact" variant="outlined" hide-details class="activity-filter" />
        <SelectField v-model="filterApp" :items="apps" :loading="listsLoading" item-title="name" item-value="id" label="App" clearable density="compact" variant="outlined" hide-details class="activity-filter" />
        <SelectField v-model="filterActor" :items="actors" :loading="loading" item-title="title" item-value="id" label="Who" clearable density="compact" variant="outlined" hide-details class="activity-filter" />
        <v-text-field v-model="filterFrom" type="date" label="From" density="compact" variant="outlined" hide-details class="activity-date" />
        <v-text-field v-model="filterTo" type="date" label="To" density="compact" variant="outlined" hide-details class="activity-date" />
      </div>
      <div class="activity-filters-bar">
        <button
          type="button"
          class="mb-filter-chip activity-filters-button"
          :class="{ 'mb-filter-chip--chosen': filterCount }"
          aria-haspopup="dialog"
          :aria-label="filterCount ? `Filters: ${filterCount} on` : undefined"
          @click="openFilters"
        >
          <v-icon icon="$tune" size="18" aria-hidden="true" />Filters<span v-if="filterCount" class="activity-filters-count">{{ filterCount }}</span>
        </button>
      </div>
      <p v-if="actorsNote" class="mb-text-12 text-on-surface-variant mb-0">{{ actorsNote }}</p>
      <MercbotDialogFrame :open="filtersOpen" title="Filters" :width="480" :frame="{ 'data-testid': 'activity-filters-sheet' }" @close="filtersOpen = false">
        <div class="activity-sheet">
          <SelectField v-model="draft.table" :items="liveTables" :loading="listsLoading" item-title="label" item-value="id" label="Table" clearable variant="outlined" hide-details />
          <SelectField v-model="draft.app" :items="apps" :loading="listsLoading" item-title="name" item-value="id" label="App" clearable variant="outlined" hide-details />
          <SelectField v-model="draft.actor" :items="actors" :loading="loading" item-title="title" item-value="id" label="Who" clearable variant="outlined" hide-details />
          <v-text-field v-model="draft.from" type="date" label="From" variant="outlined" hide-details />
          <v-text-field v-model="draft.to" type="date" label="To" variant="outlined" hide-details />
        </div>
        <template #actions>
          <v-btn variant="text" @click="clearFromSheet">Clear</v-btn>
          <MercbotPill tone="dark" @click="applyFilters">Apply</MercbotPill>
        </template>
      </MercbotDialogFrame>
    </template>
    <v-alert v-if="problem" type="error" variant="tonal" density="compact">
      {{ problem }}
      <template #append><v-btn variant="text" size="small" @click="load()">Try again</v-btn></template>
    </v-alert>
    <template v-if="loading && !events.length">
      <v-skeleton-loader v-for="index in 4" :key="index" type="list-item-two-line" />
    </template>
    <div v-else-if="!events.length && !problem" class="d-flex align-center flex-wrap ga-2 text-on-surface-variant" role="status">
      {{ emptyText }}
      <v-btn v-if="filtered" variant="text" size="small" @click="clearFilters">Clear filters</v-btn>
    </div>
    <!-- The changes, a list a screen reader names and counts, each change an item of it. -->
    <div v-if="events.length" class="d-flex flex-column ga-3" role="list" aria-label="Changes">
      <v-card v-for="event in events" :key="event.id" flat class="pa-3 activity-event" role="listitem">
        <div class="activity-event__what">
          <strong>{{ who(event) }}</strong> {{ summary(event) }}{{ through(event) }}
          <a v-if="proposalOf(event)" :href="proposalOf(event).url" target="_blank" rel="noopener noreferrer">{{ proposalOf(event).label }}</a>
        </div>
        <div class="text-on-surface-variant">{{ where(event) }}<template v-if="where(event)"> · </template>{{ when(event.at) }}</div>
        <div v-if="showChanges(event)" class="mt-1">
          <div v-for="change in changes(event)" :key="change.id">
            {{ change.label }}: <span v-if="event.action === 'update'" class="text-on-surface-variant">{{ change.before }} → </span>{{ change.after }}
          </div>
        </div>
      </v-card>
    </div>
    <v-btn v-if="more" variant="text" :disabled="loading" @click="load(events.at(-1).id)">{{ loading ? "Loading…" : "Show older" }}</v-btn>
  </div>
</template>

<style scoped>
/* A computer's filters: a row of the five fields that wraps onto another line rather than squeeze a field narrower than
   its label. */
.activity-filters {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}
.activity-filter {
  flex: 1 1 180px;
  min-width: 180px;
  max-width: 240px;
}
.activity-date {
  flex: 1 1 160px;
  min-width: 160px;
  max-width: 190px;
}

/* A phone's: one Filters button (docs/ui-style.md's filter chip, chosen while a filter is on) opening the sheet. */
.activity-filters-bar {
  display: none;
}
.activity-filters-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  margin-inline-start: 2px;
  padding: 0 5px;
  border-radius: 9px;
  background: rgb(var(--v-theme-on-secondary-container));
  color: rgb(var(--v-theme-secondary-container));
  font-size: 11px;
  font-weight: 600;
  line-height: 16px;
}
.activity-sheet {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
@media (max-width: 599px) {
  .activity-filters {
    display: none;
  }
  .activity-filters-bar {
    display: flex;
  }
}

/* A change's description is shown whole at every width: its words wrap, and a word longer than the line breaks. */
.activity-event {
  min-width: 0;
}
.activity-event__what {
  overflow-wrap: anywhere;
}
</style>
