<script setup>
import AppEmpty from "./AppEmpty.vue";
import { useRecordPart } from "./appRecordParts.js";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";

// Cards (D-177): a table's records as Material 3 cards in a responsive grid, each with its picture on top (16:9), its
// overline, title and supporting words. With an `onOpen`, the whole card is one tap target, named by its title. The
// plumbing (rows, formulas, steps, headings, empty words) is AppList's, shared in appRecordParts.js.
const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true }
});
const { runtime, queryName, rows, loading, list, hasMore, said, pictureOf, pictureFailed, groups, rowKey, opens, isPending, tapItem, empty } = useRecordPart(props);
</script>

<template>
  <div class="app-cards">
    <div v-if="loading" class="app-cards__grid" aria-busy="true">
      <v-skeleton-loader v-for="index in 3" :key="index" type="image, article" />
    </div>
    <AppEmpty v-else-if="!rows.length" :icon="empty.icon" :text="empty.text" :action="empty.clear ? 'Clear filters' : ''" @act="runtime.clearFilters(queryName)" />
    <template v-else>
      <section v-for="group in groups" :key="group.heading ?? 'all'" class="app-cards__group">
        <h3 v-if="group.heading !== null" class="app-cards__heading">{{ group.heading }}</h3>
        <div class="app-cards__grid">
          <v-card
            v-for="(record, index) in group.rows"
            :key="rowKey(record, index)"
            v-pending="opens && isPending(record)"
            variant="flat"
            :link="opens"
            :role="opens ? 'button' : undefined"
            :tabindex="opens ? 0 : undefined"
            :aria-label="opens ? said(node.title, record) : undefined"
            class="app-cards__card"
            @click="tapItem(record)"
            @keydown.enter.prevent="tapItem(record)"
            @keydown.space.prevent="tapItem(record)"
          >
            <img
              v-if="pictureOf(node.image, record)"
              :src="pictureOf(node.image, record).src"
              alt=""
              loading="lazy"
              class="app-cards__media"
              @error="pictureFailed(pictureOf(node.image, record))"
            >
            <div class="app-cards__body">
              <div v-if="said(node.overline, record)" class="app-cards__overline">{{ said(node.overline, record) }}</div>
              <div class="app-cards__title">{{ said(node.title, record) }}</div>
              <div v-if="said(node.supporting, record)" class="app-cards__supporting">{{ said(node.supporting, record) }}</div>
            </div>
          </v-card>
        </div>
      </section>
    </template>
    <div v-if="hasMore" class="app-cards__more-row">
      <p class="app-cards__count mb-text-12 text-on-surface-variant" role="status" aria-live="polite">{{ rows.length }} of {{ list.total }}</p>
      <v-btn variant="text" prepend-icon="$expand" v-pending="list.extending" @click="!list.extending && runtime.showMore(queryName)">Show more</v-btn>
    </div>
  </div>
</template>

<style scoped>
.app-cards__group + .app-cards__group {
  margin-top: 24px;
}
/* Material 3's list subheader, title-small (14/20 at 600), over a group's cards. */
.app-cards__heading {
  margin: 0 0 8px;
  font-size: 14px;
  line-height: 20px;
  font-weight: 600;
  color: rgb(var(--v-theme-on-surface-variant));
}
/* One column on a phone, two at medium, three or four when wide; 24px apart, and 16px on a phone (docs/ui-style.md,
   section 7: the one phone breakpoint). */
.app-cards__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr));
  gap: 24px;
}
@media (max-width: 599px) {
  .app-cards__grid {
    gap: 16px;
  }
}
/* A filled card on the surface-container role, set apart by its 1px outline-variant edge (docs/ui-style.md, sections 4
   and 5): flat, 12px corners. */
.app-cards__card {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 12px;
  background: rgb(var(--v-theme-surface-container-low));
  color: rgb(var(--v-theme-on-surface));
}
.app-cards__card:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}
.app-cards__media {
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
  object-fit: cover;
  background: rgb(var(--v-theme-surface-container-high));
}
.app-cards__body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 16px;
}
/* Label-medium: 12/16 at 600. */
.app-cards__overline {
  font-size: 12px;
  line-height: 16px;
  font-weight: 600;
  color: rgb(var(--v-theme-on-surface-variant));
}
/* Title-medium: 16/24 at 600. */
.app-cards__title {
  font-size: 16px;
  line-height: 24px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
/* Body-medium: 14/20, wrapping up to three lines. */
.app-cards__supporting {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  overflow: hidden;
  font-size: 14px;
  line-height: 20px;
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-cards__more-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 48px;
  margin-top: 8px;
}
.app-cards__count {
  margin: 0;
  font-variant-numeric: tabular-nums;
}
</style>
