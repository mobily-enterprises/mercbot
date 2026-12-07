<script setup>
import AppEmpty from "./AppEmpty.vue";
import { useRecordPart } from "./appRecordParts.js";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";

// Filter chips (D-167, Material 3): one chip a row, picked or not by the row's `selected`, for choosing several things
// (the shops of a run). A tap runs the part's steps on the chip's row, as a list's item does; a picked chip is filled,
// with a check, and says it is pressed to a screen reader. Each is 32dp with a 48dp target (material-web), so rows of
// chips sit 16px apart, where their targets meet and never overlap.
const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true }
});

// The rows and a tap's steps are the record parts' (appRecordParts.js).
const { runtime, rows, loading, rowScope, isPending, run } = useRecordPart(props);
const label = (record) => String(runtime.evaluate(props.node.label, rowScope(record)) ?? "");
const selected = (record) => runtime.evaluate(props.node.selected, rowScope(record)) === true;
// While a tap's steps run, the chip tapped is pending (v-pending, not disabled): it keeps the keyboard's place and takes
// no second tap; the others stay usable.
const tap = (record) => run("do", record);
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
.app-chips__row {
  display: flex;
  flex-wrap: wrap;
  column-gap: 8px;
  row-gap: 16px;
}
</style>
