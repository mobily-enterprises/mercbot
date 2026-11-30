<script setup>
import { computed, inject, reactive } from "vue";
import AppEmpty from "./AppEmpty.vue";
import { APP_SCREEN_KEY } from "./screenKeys.js";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";

// Filter chips (D-167, Material 3): one chip a row, picked or not by the row's `selected`, for choosing several things
// (the shops of a run). A tap runs the part's steps on the chip's row, as a list's item does; a picked chip is filled,
// with a check, and says it is pressed to a screen reader. Each is 32dp with a 48dp target (material-web), so rows of
// chips sit 16px apart, where their targets meet and never overlap.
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
// While a tap's steps run, the chip tapped is pending (v-pending, not disabled): it keeps the keyboard's place and takes
// no second tap; the others stay usable.
const sentRow = (record) => {
  const scope = rowScope(record);
  return scope.table === null ? scope.record : (record?.id ?? null);
};
const pending = reactive(new Set());
const isPending = (record) => pending.has(JSON.stringify(sentRow(record)));
async function tap(record) {
  const key = JSON.stringify(sentRow(record));
  if (pending.has(key)) return;
  pending.add(key);
  try {
    await runtime.run(`${props.path}/do`, { row: sentRow(record) });
  } finally {
    pending.delete(key);
  }
}
</script>

<template>
  <div class="app-chips">
    <v-skeleton-loader v-if="loading" type="chip@3" />
    <AppEmpty v-else-if="!rows.length" text="Nothing to choose from yet." />
    <div v-else class="app-chips__row" role="group">
      <v-chip
        v-for="(record, index) in rows"
        :key="record.id ?? index"
        :variant="selected(record) ? 'flat' : 'outlined'"
        :color="selected(record) ? 'secondary-container' : undefined"
        :prepend-icon="selected(record) ? '$check' : undefined"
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
.app-chips__row {
  display: flex;
  flex-wrap: wrap;
  column-gap: 8px;
  row-gap: 16px;
}
</style>
