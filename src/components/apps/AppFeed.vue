<script setup>
import AppEmpty from "./AppEmpty.vue";
import { useRecordPart } from "./appRecordParts.js";
import { dayText, isDay, showValue } from "./appRuntime.js";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";

// A feed (D-177): a table's records as a vertical stream of entries, newest first as the query sorts them: who (an
// avatar, the picture or the first letter, with `by`) and when on one line, then the title and the whole text, its line
// breaks kept. With an `onOpen`, the whole entry is one tap target, named by its title. The plumbing (rows, formulas,
// steps, empty words) is AppList's, shared in appRecordParts.js.
const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true }
});
const { runtime, queryName, rows, loading, list, hasMore, rowScope, said, pictureOf, pictureFailed, initialOf, rowKey, opens, isPending, tapItem, empty } = useRecordPart(props);

// The time as its field's type shows it (a moment in the reader's time zone, a day in their locale).
const timeField = (record) => rowScope(record).table?.fields.find((entry) => entry.key === props.node.time);
function timeText(record) {
  const value = record[props.node.time];
  const text = timeField(record) ? showValue(timeField(record), value) : isDay(value) ? dayText(value) : String(value ?? "");
  return text === "—" ? "" : text;
}
const whoOf = (record) => said(props.node.by, record);
// The avatar's letter: the author's, else the entry's title's.
const letterOf = (record) => initialOf(whoOf(record) || said(props.node.title, record));
</script>

<template>
  <div class="app-feed">
    <div v-if="loading" aria-busy="true">
      <v-skeleton-loader v-for="index in 3" :key="index" type="list-item-avatar-three-line" />
    </div>
    <AppEmpty v-else-if="!rows.length" :icon="empty.icon" :text="empty.text" :action="empty.clear ? 'Clear filters' : ''" @act="runtime.clearFilters(queryName)" />
    <ol v-else class="app-feed__list">
      <li v-for="(record, index) in rows" :key="rowKey(record, index)" class="app-feed__item">
        <div
          v-pending="opens && isPending(record)"
          class="app-feed__entry"
          :class="{ 'app-feed__entry--opens': opens }"
          :role="opens ? 'button' : undefined"
          :tabindex="opens ? 0 : undefined"
          :aria-label="opens ? said(node.title, record) : undefined"
          @click="tapItem(record)"
          @keydown.enter.prevent="tapItem(record)"
          @keydown.space.prevent="tapItem(record)"
        >
          <v-avatar color="secondary-container" size="40" class="app-feed__avatar">
            <img v-if="pictureOf(node.image, record)" :src="pictureOf(node.image, record).src" alt="" loading="lazy" class="app-feed__picture" @error="pictureFailed(pictureOf(node.image, record))">
            <span v-else class="app-feed__letter" aria-hidden="true">{{ letterOf(record) }}</span>
          </v-avatar>
          <div class="app-feed__words">
            <div class="app-feed__meta">
              <span v-if="whoOf(record)" class="app-feed__by">{{ whoOf(record) }}</span>
              <time v-if="timeText(record)" class="app-feed__time" :datetime="String(record[node.time])">{{ timeText(record) }}</time>
            </div>
            <div class="app-feed__title">{{ said(node.title, record) }}</div>
            <p v-if="said(node.text, record)" class="app-feed__text">{{ said(node.text, record) }}</p>
          </div>
        </div>
      </li>
    </ol>
    <div v-if="hasMore" class="app-feed__more-row">
      <p class="app-feed__count mb-text-12 text-on-surface-variant" role="status" aria-live="polite">{{ rows.length }} of {{ list.total }}</p>
      <v-btn variant="text" prepend-icon="$expand" v-pending="list.extending" @click="!list.extending && runtime.showMore(queryName)">Show more</v-btn>
    </div>
  </div>
</template>

<style scoped>
.app-feed__list {
  max-width: 720px;
  margin: 0;
  padding: 0;
  list-style: none;
}
/* The M3 list's divider between entries, never after the last. */
.app-feed__item + .app-feed__item {
  border-top: 1px solid rgb(var(--v-theme-outline-variant));
}
.app-feed__entry {
  position: relative;
  display: flex;
  gap: 16px;
  padding: 12px 0;
}
/* A tappable entry: the state layer (hover 8%, focus and press 10%) on the whole entry, and the focus ring. */
.app-feed__entry--opens {
  cursor: pointer;
}
.app-feed__entry--opens::before {
  content: "";
  position: absolute;
  inset: 0;
  background: rgb(var(--v-theme-on-surface));
  opacity: 0;
  pointer-events: none;
  transition: opacity 150ms linear;
}
.app-feed__entry--opens:hover::before {
  opacity: 0.08;
}
.app-feed__entry--opens:focus-visible::before,
.app-feed__entry--opens:active::before {
  opacity: 0.1;
}
.app-feed__entry--opens:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: -2px;
}
.app-feed__avatar {
  flex: none;
}
.app-feed__picture {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.app-feed__letter {
  font-size: 15px;
  line-height: 24px;
  color: rgb(var(--v-theme-on-secondary-container));
}
.app-feed__words {
  min-width: 0;
  flex: 1;
}
/* By (title-small, 14/20 at 600) and time (body-small, 12/16) on one line. */
.app-feed__meta {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}
.app-feed__by {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  line-height: 20px;
  font-weight: 600;
}
.app-feed__time {
  flex: none;
  font-size: 12px;
  line-height: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
}
/* Title-medium: 16/24 at 600. */
.app-feed__title {
  font-size: 16px;
  line-height: 24px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
/* Body-medium: 14/20, its line breaks kept and every line shown. */
.app-feed__text {
  margin: 4px 0 0;
  font-size: 14px;
  line-height: 20px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.app-feed__more-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 48px;
  margin-top: 8px;
}
.app-feed__count {
  margin: 0;
  font-variant-numeric: tabular-nums;
}
</style>
