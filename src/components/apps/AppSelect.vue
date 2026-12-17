<script setup>
import { computed } from "vue";
import { useRecordPart } from "./appRecordParts.js";
import { readProblem } from "./appRuntime.js";

// A select (D-283, Material 3's exposed dropdown menu): one line opening a menu of a query's rows, for choosing among more
// than chips hold, so the screen's main task stays in a phone's first screen. It is always the platform's outlined field
// with its ▾, which an app's style can't take away, so it looks like something to tap. What's picked is a text screen
// value ("" for nothing, which reads "All"); with `multiple` the menu ticks several, kept as a list screen value (D-283,
// amended 2026-12-16: [] for nothing, which reads "All"), so a choice with a comma in its value stays one choice, and
// the field shows the first and how many more, staying one line.
const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true }
});

const { runtime, queryName, rows, loading, rowScope } = useRecordPart(props);
// Rows that couldn't be read say why under the field (D-220: the server's words when it refused), never an "All" with
// nothing to choose; with its rows in, it keeps no message line.
const problem = computed(() => (rows.value.length ? null : readProblem(runtime, queryName.value)));
const stateName = computed(() => String(props.node.bind || "").split(".")[1] || "");
// A choice keeps its `value` (its row's id unless it says; a totals query's group by its key).
const valueOf = (record) => {
  const value = props.node.value === undefined ? (record?.id ?? record?.key) : runtime.evaluate(props.node.value, rowScope(record));
  return value === null || value === undefined ? "" : String(value);
};
const items = computed(() => rows.value.map((record) => ({ title: String(runtime.evaluate(props.node.option, rowScope(record)) ?? ""), value: valueOf(record) })));
// A multiple select saved before lists, whose screen value is still text, keeps its ticks joined by commas, as it did.
const picked = computed({
  get: () => {
    const kept = runtime.state?.[stateName.value];
    if (Array.isArray(kept)) return kept.map(String);
    const text = String(kept ?? "");
    if (!props.node.multiple) return text || null;
    return text ? text.split(",") : [];
  },
  set: (next) => {
    if (!runtime.state) return;
    const ticked = Array.isArray(next) ? next.filter(Boolean).map(String) : null;
    if (Array.isArray(runtime.state[stateName.value])) runtime.state[stateName.value] = ticked ?? [];
    else runtime.state[stateName.value] = ticked ? ticked.join(",") : String(next ?? "");
  }
});
const more = computed(() => (Array.isArray(picked.value) ? picked.value.length - 1 : 0));
const label = computed(() => String(runtime.evaluate(props.node.label) ?? ""));
</script>

<template>
  <!-- readable-check: allow selection-field - data: its choices are the rows of the screen's own query, read with the screen -->
  <v-select
    v-model="picked"
    :items="items"
    :label="label"
    :multiple="Boolean(node.multiple)"
    :loading="loading"
    placeholder="All"
    persistent-placeholder
    variant="outlined"
    density="comfortable"
    menu-icon="$dropdown"
    :hide-details="!problem"
    :error-messages="problem?.text || []"
    clearable
    class="app-select"
  >
    <template v-if="node.multiple" #selection="{ item, index }">
      <span v-if="index === 0" class="v-select__selection-text">{{ item.title }}<span v-if="more > 0" class="app-select__more"> +{{ more }}</span></span>
    </template>
  </v-select>
</template>

<style scoped>
/* One line on a phone, its column's width; on a wide window no wider than a menu needs. */
.app-select {
  max-width: 420px;
}
.app-select__more {
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
