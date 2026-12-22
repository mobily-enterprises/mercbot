<script setup>
import AppEmpty from "./AppEmpty.vue";
import AppStatusChip from "./AppStatusChip.vue";
import { useRecordPart } from "./appRecordParts.js";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";

// A gallery (D-177): a table's records as square picture tiles in a Material 3 image list, the title (and supporting
// words) on a scrim at the tile's foot. A record without a picture, or one that can't be read, shows a quiet
// placeholder with its title's first letter. A tile's status chip (D-334) sits on its picture's top corner, as a badge. With an `onOpen`, the whole tile is one tap target, named by its title.
// The plumbing (rows, formulas, steps, headings, empty words) is AppList's, shared in appRecordParts.js.
const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true }
});
const { runtime, queryName, rows, loading, list, hasMore, said, pictureOf, pictureFailed, chipOf, initialOf, groups, rowKey, opens, isPending, tapItem, empty } = useRecordPart(props);
</script>

<template>
  <div class="app-gallery">
    <div v-if="loading" class="app-gallery__grid" aria-busy="true">
      <v-skeleton-loader v-for="index in 6" :key="index" type="image" class="app-gallery__skeleton" />
    </div>
    <AppEmpty v-else-if="!rows.length" :icon="empty.icon" :text="empty.text" :action="empty.clear ? 'Clear filters' : ''" @act="runtime.clearFilters(queryName)" />
    <template v-else>
      <section v-for="group in groups" :key="group.heading ?? 'all'" class="app-gallery__group">
        <h3 v-if="group.heading !== null" class="app-gallery__heading">{{ group.heading }}</h3>
        <div class="app-gallery__grid">
          <v-card
            v-for="(record, index) in group.rows"
            :key="rowKey(record, index)"
            v-pending="opens && isPending(record)"
            variant="flat"
            :link="opens"
            :role="opens ? 'button' : undefined"
            :tabindex="opens ? 0 : undefined"
            :aria-label="opens ? said(node.title, record) : undefined"
            class="app-gallery__tile"
            @click="tapItem(record)"
            @keydown.enter.prevent="tapItem(record)"
            @keydown.space.prevent="tapItem(record)"
          >
            <img
              v-if="pictureOf(node.image, record)"
              :src="pictureOf(node.image, record).src"
              :alt="opens ? '' : said(node.title, record)"
              loading="lazy"
              class="app-gallery__picture"
              @error="pictureFailed(pictureOf(node.image, record))"
            >
            <div v-else class="app-gallery__placeholder" aria-hidden="true">{{ initialOf(said(node.title, record)) }}</div>
            <AppStatusChip v-if="chipOf(record)" :chip="chipOf(record)" size="small" class="app-gallery__chip" />
            <div class="app-gallery__scrim">
              <div class="app-gallery__title">{{ said(node.title, record) }}</div>
              <div v-if="said(node.supporting, record)" class="app-gallery__supporting">{{ said(node.supporting, record) }}</div>
            </div>
          </v-card>
        </div>
      </section>
    </template>
    <div v-if="hasMore" class="app-gallery__more-row">
      <p class="app-gallery__count mb-text-12 text-on-surface-variant" role="status" aria-live="polite">{{ rows.length }} of {{ list.total }}</p>
      <v-btn variant="text" prepend-icon="$expand" v-pending="list.extending" @click="!list.extending && runtime.showMore(queryName)">Show more</v-btn>
    </div>
  </div>
</template>

<style scoped>
.app-gallery__group + .app-gallery__group {
  margin-top: 24px;
}
/* Material 3's list subheader, title-small (14/20 at 600), over a group's tiles. */
.app-gallery__heading {
  margin: 0 0 8px;
  font-size: 14px;
  line-height: 20px;
  font-weight: 600;
  color: rgb(var(--v-theme-on-surface-variant));
}
/* Two columns on a phone, up to six on a wide window; tiles 8px apart. */
.app-gallery__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 160px), 1fr));
  gap: 8px;
}
/* Material 3's image list tile: square, the picture covering it, corners from the guide's small radius (8px). */
.app-gallery__tile {
  position: relative;
  aspect-ratio: 1;
  overflow: hidden;
  border-radius: 8px;
  background: rgb(var(--v-theme-surface-container-high));
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-gallery__tile:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}
.app-gallery__picture {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
/* No picture: a quiet tile with the title's first letter. */
.app-gallery__placeholder {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 22px;
  line-height: 28px;
  font-weight: 600;
  color: rgb(var(--v-theme-on-surface-variant));
}
/* A tile's status chip on its picture's top corner, 8px in: a tonal chip's tint over the surface, so its words read on
   any picture, in light and dark (a named colour's fill is its own). */
.app-gallery__chip {
  position: absolute;
  top: 8px;
  inset-inline-start: 8px;
  background: rgb(var(--v-theme-surface));
}
/* Text protection (Material 3's image list): the words on a scrim of the inverse surface fading in from the picture,
   in its own on-colour, so they read in light and dark. */
.app-gallery__scrim {
  position: absolute;
  inset-inline: 0;
  bottom: 0;
  padding: 24px 8px 8px;
  background: linear-gradient(to top, rgba(var(--v-theme-inverse-surface), 0.85), rgba(var(--v-theme-inverse-surface), 0));
  color: rgb(var(--v-theme-inverse-on-surface));
}
.app-gallery__title,
.app-gallery__supporting {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* Title-small, 14/20 at 600; body-small, 12/16. */
.app-gallery__title {
  font-size: 14px;
  line-height: 20px;
  font-weight: 600;
}
.app-gallery__supporting {
  font-size: 12px;
  line-height: 16px;
}
.app-gallery__skeleton {
  aspect-ratio: 1;
}
.app-gallery__more-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 48px;
  margin-top: 8px;
}
.app-gallery__count {
  margin: 0;
  font-variant-numeric: tabular-nums;
}
</style>
