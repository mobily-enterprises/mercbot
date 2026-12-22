<script setup>
import { computed, reactive } from "vue";
import AppConfirm from "./AppConfirm.vue";
import AppEmpty from "./AppEmpty.vue";
import AppStatusChip from "./AppStatusChip.vue";
import MercbotMenu from "@/components/mercbot/MercbotMenu.vue";
import { useRecordPart } from "./appRecordParts.js";
import { useRecordOrder } from "./appRecordOrder.js";
import { undoWords } from "./appListItems.js";
import { ICON_PATHS } from "./appRuntime.js";
import { destructive } from "./appPanes.js";
import { useAsking } from "./useAsking.js";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";

// Cards (D-177): a table's records as Material 3 cards in a responsive grid, each with its picture on top (16:9), its
// overline, title and supporting words, and its status chip (D-334) under them. With an `onOpen`, the whole card is one tap target, named by its title. The
// plumbing (rows, formulas, steps, headings, empty words) is AppList's, shared in appRecordParts.js.
const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true }
});
const { runtime, queryName, rows, loading, list, hasMore, said, pictureOf, pictureFailed, chipOf, groups, rowKey, opens, isPending, tapItem, empty, run, rowScope, sentRow, shown } = useRecordPart(props);
// Cards in their own order (D-334, appRecordOrder.js): each dragged onto another, or moved up and down from its ⋮ menu.
const { orders, canMoveUp, canMoveDown, moveUp, moveDown, rowDrag } = useRecordOrder(props, runtime, { rows, hasMore });

// A card's buttons (D-328, Material 3's card actions): the first `onCard` (all, up to five, when it doesn't say) in a row
// at the card's foot, the rest in its ⋮ menu; each shown on the cards its `showIf` keeps, named with its card's title,
// and one with an `undo` offers Undo in the snackbar after it ran, as a list item's trailing button does; one with a
// `confirm` asks first in its own words, a formula of the card's record, as a list item's menu item does (D-334).
const CARD_BUTTONS_MOST = 5;
const actions = computed(() => (Array.isArray(props.node.actions) ? props.node.actions : []).map((action, index) => ({ ...action, index })));
const onCard = computed(() => Math.min(Number.isInteger(props.node.onCard) ? props.node.onCard : actions.value.length, CARD_BUTTONS_MOST));
const shows = (action, record) => !action.showIf || runtime.evaluate(action.showIf, rowScope(record)) === true;
const buttonsOf = (record) => actions.value.slice(0, onCard.value).filter((action) => shows(action, record));
const menuOf = (record) => actions.value.slice(onCard.value).filter((action) => shows(action, record));
const actionName = (label, record) => {
  const title = shown(props.node.title, record);
  return title ? `${label}: ${title}` : label;
};
const undo = reactive({ open: false, row: null, label: "", place: "" });
const { asking, confirming, ask } = useAsking();
/**
 * A button on the card, or picked in its ⋮ menu (`opener`, useAsking.js): one with a question asks it first.
 * @param {(() => HTMLElement | null) | null} opener
 */
function pick(action, record, opener = null) {
  if (!action.confirm) return press(action, record);
  if (opener) ask({ action, record }, opener);
  else asking.value = { action, record };
}
const question = computed(() => (asking.value ? String(runtime.evaluate(asking.value.action.confirm, rowScope(asking.value.record)) ?? "") : ""));
async function press(action, record) {
  const said = await run(`actions/${action.index}/do`, record, `action-${action.index}`, { saysItself: Boolean(action.undo) });
  if (said && action.undo) Object.assign(undo, { open: true, row: sentRow(record), label: undoWords(said, action.label, shown(props.node.title, record)), place: `actions/${action.index}/undo` });
}
function undoLast() {
  undo.open = false;
  runtime.run(`${props.path}/${undo.place}`, { row: undo.row });
}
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
            v-bind="rowDrag(record)"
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
              <AppStatusChip v-if="chipOf(record)" :chip="chipOf(record)" class="app-cards__chip" />
            </div>
            <!-- Its buttons are their own targets: a press runs its steps and never opens the card. -->
            <div v-if="buttonsOf(record).length || menuOf(record).length || orders" class="app-cards__actions" @click.stop @keydown.stop>
              <v-btn
                v-for="action in buttonsOf(record)"
                :key="action.index"
                variant="tonal"
                :prepend-icon="ICON_PATHS[action.icon]"
                :aria-label="actionName(action.label, record)"
                v-pending="isPending(record, `action-${action.index}`)"
                @click="pick(action, record)"
              >
                {{ action.label }}
              </v-btn>
              <MercbotMenu v-if="menuOf(record).length || orders" location="bottom end">
                <template #activator="{ props: activator }">
                  <v-btn v-bind="activator" icon="$moreVert" variant="text" size="small" class="app-cards__more" :aria-label="`More actions for ${shown(node.title, record)}`" />
                </template>
                <template #default="{ menu, opener }">
                  <v-list v-bind="menu">
                    <v-list-item
                      v-for="action in menuOf(record)"
                      :key="action.index"
                      role="menuitem"
                      :prepend-icon="ICON_PATHS[action.icon]"
                      :title="action.label"
                      :base-color="destructive(action.do) ? 'error' : undefined"
                      @click="pick(action, record, opener)"
                    />
                    <!-- In their own order, the keyboard's and a phone's way to move the card a place (D-334). -->
                    <v-list-item v-if="canMoveUp(record)" role="menuitem" prepend-icon="$arrowup" title="Move up" @click="moveUp(record)" />
                    <v-list-item v-if="canMoveDown(record)" role="menuitem" prepend-icon="$arrowdown" title="Move down" @click="moveDown(record)" />
                  </v-list>
                </template>
              </MercbotMenu>
              <!-- Its drag handle (Material 3's drag indicator): the card is dragged by it, or anywhere; the menu moves it too. -->
              <v-icon v-if="orders" icon="$dragIndicator" color="on-surface-variant" class="app-cards__handle" aria-hidden="true" />
            </div>
          </v-card>
        </div>
      </section>
    </template>
    <div v-if="hasMore" class="app-cards__more-row">
      <p class="app-cards__count mb-text-12 text-on-surface-variant" role="status" aria-live="polite">{{ rows.length }} of {{ list.total }}</p>
      <v-btn variant="text" prepend-icon="$expand" v-pending="list.extending" @click="!list.extending && runtime.showMore(queryName)">Show more</v-btn>
    </div>
    <AppConfirm
      v-if="actions.some((action) => action.confirm)"
      v-model="confirming"
      :title="question"
      :confirm-label="asking ? asking.action.label : ''"
      :danger="Boolean(asking && destructive(asking.action.do))"
      @confirm="press(asking.action, asking.record)"
    />
    <v-snackbar v-if="actions.some((action) => action.undo)" v-model="undo.open" timeout="5000" class="app-snackbar" :style="{ marginBottom: 'calc(8px + var(--app-snackbar-bottom, 0px))' }">
      {{ undo.label }}
      <template v-if="undo.place" #actions>
        <v-btn variant="text" @click="undoLast">Undo</v-btn>
      </template>
    </v-snackbar>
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
/* Material 3's outlined card: the surface colour, set apart by its 1px outline-variant edge alone, flat, 12px corners;
   never a container fill as well as the edge, which is none of Material 3's three cards. */
.app-cards__card {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 12px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
}
/* A card in its own order is picked up to be moved. */
.app-cards__card[draggable="true"] {
  cursor: grab;
}
.app-cards__card:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}
/* Material 3's card actions: a row of buttons at the card's foot, 8px apart, on the card's 16px keyline, wrapping on a
   narrow card; its ⋮ at the end. */
.app-cards__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: auto;
  padding: 0 16px 16px;
}
.app-cards__more {
  margin-left: auto;
}
.app-cards__handle {
  cursor: grab;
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
/* The status chip 8px under the words above it (4px of the body's gap, and 4px more). */
.app-cards__chip {
  margin-top: 4px;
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
