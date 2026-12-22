<script setup>
import AppEmpty from "./AppEmpty.vue";
import { useRecordPart } from "./appRecordParts.js";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { computed } from "vue";
import { useTheme } from "vuetify";
import { MOST_CHOICES, choiceLook, referencedLook } from "@local/apps/shared";
import { readProblem } from "./appRuntime.js";
import { valueChipLook } from "./appColours.js";

// Filter chips (D-167, Material 3): one chip a row, picked or not by the row's `selected`, for choosing several things
// (the shops of a run). A tap runs the part's steps on the chip's row, as a list's item does; a picked chip is filled,
// with a check, and says it is pressed to a screen reader. Each is 32dp with a 48dp target (material-web), so rows of
// chips sit 16px apart, where their targets meet and never overlap.
const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true }
});

// The rows and a tap's steps are the record parts' (appRecordParts.js).
const { runtime, queryName, rows, loading, rowScope, isPending, run } = useRecordPart(props);
// No rows because the read was refused or failed says why (D-220), as a list does, never that there's nothing to choose.
const problem = computed(() => readProblem(runtime, queryName.value));
const label = (record) => String(runtime.evaluate(props.node.label, rowScope(record)) ?? "");
const selected = (record) => runtime.evaluate(props.node.selected, rowScope(record)) === true;
// A chip of a choice whose look has an icon, or a tone with one (D-334: a totals query's group of a choice field, or a
// row's "=row.status"), shows that icon while it isn't picked; a picked chip shows its check, as every filter chip does.
const theme = useTheme();
const groupField = computed(() => {
  const groupBy = runtime.screen.data?.[queryName.value]?.groupBy;
  return typeof groupBy === "string" ? runtime.queryTable(queryName.value)?.fields.find((entry) => entry.key === groupBy) : null;
});
const lookOf = (record) => (groupField.value ? choiceLook(groupField.value, record.key) : referencedLook(props.node.label, rowScope(record).table, record));
const icons = computed(() => new Map(rows.value.map((record) => [record, valueChipLook(undefined, lookOf(record), theme.current.value.dark).icon])));
// While a tap's steps run, the chip tapped is pending (v-pending, not disabled): it keeps the keyboard's place and takes
// no second tap; the others stay usable.
const tap = (record) => run("do", record);

// Past MOST_CHOICES rows chips are a wall that pushes the screen's main task off a phone's first screen (D-283), so they
// are drawn as a select, Material 3's outlined field with its ▾, named by the part's `menu` (a records piece's filter
// names its field): its menu ticks the picked rows, and ticking or unticking one is a tap on its chip, so the part's own
// steps keep deciding what's picked (one at a time, or several).
const asMenu = computed(() => rows.value.length > MOST_CHOICES);
const menuItems = computed(() => rows.value.map((record, index) => ({ title: label(record), value: String(index) })));
const menuPicked = computed(() => rows.value.flatMap((record, index) => (selected(record) ? [String(index)] : [])));
async function choose(next) {
  const wanted = new Set(Array.isArray(next) ? next : []);
  const before = new Set(menuPicked.value);
  const toggled = rows.value.filter((_record, index) => wanted.has(String(index)) !== before.has(String(index)));
  for (const record of toggled) await tap(record);
}
</script>

<template>
  <div class="app-chips">
    <v-skeleton-loader v-if="loading" type="chip@3" />
    <AppEmpty v-else-if="!rows.length" :icon="problem?.icon" :text="problem?.text || 'Nothing to choose from yet.'" />
    <!-- readable-check: allow selection-field - data: its choices are the rows of the screen's own query, read with the screen -->
    <v-select
      v-else-if="asMenu"
      :model-value="menuPicked"
      :items="menuItems"
      :label="node.menu || 'Choose'"
      multiple
      placeholder="All"
      persistent-placeholder
      variant="outlined"
      density="comfortable"
      menu-icon="$dropdown"
      hide-details
      clearable
      class="app-chips__menu"
      @update:model-value="choose"
    >
      <template #selection="{ item, index }">
        <span v-if="index === 0" class="v-select__selection-text">{{ item.title }}<span v-if="menuPicked.length > 1"> +{{ menuPicked.length - 1 }}</span></span>
      </template>
    </v-select>
    <div v-else class="app-chips__row" role="group">
      <v-chip
        v-for="(record, index) in rows"
        :key="record.id ?? index"
        :variant="selected(record) ? 'flat' : 'outlined'"
        :color="selected(record) ? 'secondary-container' : undefined"
        :prepend-icon="selected(record) ? '$check' : icons.get(record)"
        :aria-pressed="String(selected(record))"
        v-pending="isPending(record)"
        class="app-chips__chip"
        @click="tap(record)"
      >
        {{ label(record) }}
      </v-chip>
    </div>
  </div>
</template>

<style scoped>
/* A chip is 32px on one line; a long label (a long name, an answer) grows it a line at a time rather than ending in "…"
   (D-279), its words starting where they would. Vuetify's own layer keeps a chip on one line; these plain rules win. */
.app-chips__chip {
  height: auto;
  min-height: 32px;
  padding-block: 6px;
  white-space: normal;
  text-overflow: clip;
  -webkit-line-clamp: unset;
  line-clamp: none;
  overflow-wrap: anywhere;
}
.app-chips__menu {
  max-width: 420px;
}
.app-chips__row {
  display: flex;
  flex-wrap: wrap;
  column-gap: 8px;
  row-gap: 16px;
}
</style>
