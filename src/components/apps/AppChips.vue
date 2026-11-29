<script setup>
import { computed, inject } from "vue";
import AppEmpty from "./AppEmpty.vue";
import { APP_SCREEN_KEY } from "./screenKeys.js";

// Filter chips (D-167, Material 3): one chip a row, picked or not by the row's `selected`, for choosing several things
// (the shops of a run). A tap runs the part's steps on the chip's row, as a list's item does; a picked chip is filled,
// with a check, and says it is pressed to a screen reader.
const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true }
});

/** @type {import("../../types.js").ScreenRuntime} */
const runtime = inject(APP_SCREEN_KEY);
const queryName = computed(() => runtime.referenced(props.node.rows));
const rows = computed(() => (Array.isArray(runtime.data[queryName.value]) ? runtime.data[queryName.value] : []));
const loading = computed(() => Boolean(queryName.value) && runtime.loading.has(queryName.value));
const rowScope = (record) => runtime.rowScope(props.node.rows, record);
const label = (record) => String(runtime.evaluate(props.node.label, rowScope(record)) ?? "");
const selected = (record) => runtime.evaluate(props.node.selected, rowScope(record)) === true;
function tap(record) {
  const scope = rowScope(record);
  runtime.run(`${props.path}/do`, { row: scope.table === null ? scope.record : (record?.id ?? null) });
}
</script>

<template>
  <div class="app-chips">
    <v-skeleton-loader v-if="loading" type="chip@3" />
    <AppEmpty v-else-if="!rows.length" text="Nothing to choose from yet." />
    <div v-else class="d-flex flex-wrap ga-2" role="group">
      <v-chip
        v-for="(record, index) in rows"
        :key="record.id ?? index"
        :variant="selected(record) ? 'flat' : 'outlined'"
        :color="selected(record) ? 'secondary-container' : undefined"
        :prepend-icon="selected(record) ? '$check' : undefined"
        :aria-pressed="String(selected(record))"
        :disabled="runtime.busy.value"
        class="app-chips__chip"
        @click="tap(record)"
      >
        {{ label(record) }}
      </v-chip>
    </div>
  </div>
</template>
