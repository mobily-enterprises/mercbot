<script setup>
import { computed, inject, reactive } from "vue";
import AppSwipeRow from "./AppSwipeRow.vue";
import AppEmpty from "./AppEmpty.vue";
import MercbotTooltip from "@/components/mercbot/MercbotTooltip.vue";
import { groupRows } from "./appLists.js";
import { bleedsToKeyline, initialOf, itemTap, keepsLeadingSlot, lineCount, opensScreen, tickPlace } from "./appListItems.js";
import { FIELD_REFERENCE, ICON_PATHS, showValue } from "./appRuntime.js";
import { APP_SCREEN_KEY } from "./screenKeys.js";
import { APP_PANE_KEY, NO_APP_PANE } from "./appPanes.js";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { fileUrl } from "@/components/mercbot/filesApi.js";
import { EVERY_GROUPS } from "@local/apps/shared";

// A Material 3 list (D-167): one, two or three lines an item, under headings, with a leading icon, avatar or checkbox and
// trailing text, button or menu. A tap on the item has one meaning: it opens the item (a chevron when that goes to a
// screen), or, in a checklist without an open, it ticks. The checkbox, the trailing button and the menu run their own
// steps and never open the item (their taps stop where they are, before the row's). A swipe and its Undo are a table's
// (D-165), and a tap that ended a swipe is no tap (AppSwipeRow). Each runs on the item's row: its record's
// id, or a script's row itself (D-166).
const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true }
});

/** @type {import("../../types.js").ScreenRuntime} */
const runtime = inject(APP_SCREEN_KEY);
/** @type {{ selected: (node: Record<string, any>, record: Record<string, any>) => boolean }} In a list pane beside the item it opens (list-detail), that item is the selected one. */
const pane = inject(APP_PANE_KEY, NO_APP_PANE);
const queryName = computed(() => runtime.referenced(props.node.rows));
const rows = computed(() => (Array.isArray(runtime.data[queryName.value]) ? runtime.data[queryName.value] : []));
const loading = computed(() => Boolean(queryName.value) && runtime.loading.has(queryName.value));
const list = computed(() => runtime.lists?.[queryName.value] || { total: null, capped: false, extending: false });
// A list longer than what's shown (its query's page, 100 unless its limit says) ends with Show more, which reads the next
// page into it, and says how many of how many it shows, to a screen reader too as each page comes in.
const hasMore = computed(() => !loading.value && Number.isInteger(list.value.total) && list.value.total > rows.value.length);
const rowScope = (record) => runtime.rowScope(props.node.rows, record);
const sentRow = (record) => {
  const scope = rowScope(record);
  return scope.table === null ? scope.record : (record?.id ?? null);
};

// A plain field reference is shown by the field's type (dates, money, links), as a table's cells are.
function shown(setting, record) {
  const scope = rowScope(record);
  const key = FIELD_REFERENCE.exec(String(setting ?? ""))?.[1];
  const field = key && scope.table?.fields.find((entry) => entry.key === key);
  if (field) return showValue(field, record[key]);
  const result = runtime.evaluate(setting, scope);
  return result === undefined || result === null ? "" : String(result);
}
const lines = computed(() => lineCount(props.node));
const tap = computed(() => itemTap(props.node));
const chevron = computed(() => opensScreen(props.node));
const checkbox = computed(() => props.node.leading?.checkbox || null);
const checked = (record) => runtime.evaluate(checkbox.value.checked, rowScope(record)) === true;
const trailing = computed(() => props.node.trailing || {});

// One keyline for the screen's words (Material 3): a screen's own list reaches into the screen's margin, so its items'
// words start where the headings, chips and fields do, in a supporting pane too; and a list without a leading control keeps the leading slot when
// another list in its pane has one, so the two lists' words line up (a supporting pane's lists among themselves).
const bleeds = computed(() => bleedsToKeyline(props.path, runtime.screen?.content));
const keepsSlot = computed(() => keepsLeadingSlot(props.node, props.path, runtime.screen?.content));

// A leading picture: a plain reference to a picture field shows it; anything else, its first letter.
function avatarOf(record) {
  const key = FIELD_REFERENCE.exec(String(props.node.leading?.avatar ?? ""))?.[1];
  const field = key && rowScope(record).table?.fields.find((entry) => entry.key === key);
  const picture = field?.type === "image" && runtime.showsPictures ? record[key] : null;
  if (picture?.path) return { src: fileUrl(null, picture.path, { download: false, chat: null }), name: picture.name };
  return { letter: initialOf(shown(props.node.leading.avatar, record)) };
}

const groups = computed(() => {
  if (!props.node.groupBy) return [{ heading: null, rows: rows.value }];
  // An empty field shows as a dash; as a heading it is no value, so its items go last under Other, as a table's do.
  return groupRows(rows.value, (record) => {
    const heading = shown(props.node.groupBy, record);
    return heading === "—" ? "" : heading;
  });
});

// While a tap's steps run, the control tapped is pending (v-pending): it stays where the keyboard is, takes no second
// press and never fades as a disabled one would; every other control stays usable.
const pending = reactive(new Set());
const control = (record, part) => `${JSON.stringify(sentRow(record))} ${part}`;
const isPending = (record, part) => pending.has(control(record, part));
async function run(place, record, part = place) {
  const key = control(record, part);
  if (pending.has(key)) return false;
  pending.add(key);
  try {
    return await runtime.run(`${props.path}/${place}`, { row: sentRow(record) });
  } finally {
    pending.delete(key);
  }
}
function tick(record) {
  const place = tickPlace(props.node, checked(record));
  if (place) run(place, record, "checkbox");
}
function tapItem(record) {
  if (tap.value === "open") run("onOpen", record);
  else if (tap.value === "tick") tick(record);
}

// A swipe, also a button on the item for a mouse or keyboard: an icon button named by its label, with it as its tooltip,
// at every width (Material 3's row actions are trailing icon buttons); a swipe without an icon keeps its label as words.
const swipeIcon = computed(() => ICON_PATHS[props.node.swipe?.icon] || null);
const undo = reactive({ open: false, row: null });
async function swipeRow(record) {
  if (await run("swipe/do", record, "swipe")) Object.assign(undo, { open: true, row: sentRow(record) });
}
function undoSwipe() {
  undo.open = false;
  runtime.run(`${props.path}/swipe/undo`, { row: undo.row });
}
const empty = computed(() => {
  if (runtime.attention[queryName.value] === "private") return { icon: "$lock", text: "This list isn't available to you: its table is private." };
  if (runtime.attention[queryName.value]) return { icon: "$warning", text: "This list needs attention: it uses a field that has been removed. Ask the Builder to tidy it." };
  return { icon: "$inbox", text: props.node.empty || "Nothing here yet." };
});
</script>

<template>
  <div class="app-list">
    <div v-if="loading" aria-busy="true">
      <v-skeleton-loader v-for="index in 3" :key="index" :type="lines === 'one' ? 'list-item' : 'list-item-two-line'" />
    </div>
    <AppEmpty v-else-if="!rows.length" :icon="empty.icon" :text="empty.text" />
    <v-list v-else :lines="lines" bg-color="transparent" class="py-0" :class="{ 'app-list--bleed': bleeds }">
      <template v-for="group in groups" :key="group.heading ?? ''">
        <v-list-subheader v-if="group.heading !== null" class="app-list__heading">{{ group.heading }}</v-list-subheader>
        <AppSwipeRow v-for="(record, index) in group.rows" :key="record.id ?? index" tag="div" :swipes="Boolean(node.swipe)" @swipe="swipeRow(record)" @click="tapItem(record)">
          <v-list-item
            :link="Boolean(tap)"
            :active="pane.selected(node, record)"
            class="app-list__item"
            :class="{ 'app-list__item--done': checkbox && checked(record) }"
          >
            <template v-if="node.leading || keepsSlot" #prepend>
              <span v-if="keepsSlot" class="app-list__slot" aria-hidden="true" />
              <!-- The checkbox is its own target: its tap ticks and never reaches the item. -->
              <span v-else-if="checkbox" class="app-list__checkbox" @click.stop @pointerdown.stop @keydown.stop>
                <v-checkbox-btn
                  :model-value="checked(record)"
                  v-pending="isPending(record, 'checkbox')"
                  :disabled="checked(record) && !node.leading.checkbox.undo"
                  :aria-label="`${checked(record) ? 'Untick' : 'Tick'} ${shown(node.title, record)}`"
                  color="primary"
                  @update:model-value="tick(record)"
                />
              </span>
              <v-icon v-else-if="node.leading.icon" :icon="ICON_PATHS[node.leading.icon]" color="on-surface-variant" class="me-4" />
              <v-avatar v-else color="secondary-container" size="40" class="me-4">
                <v-img v-if="avatarOf(record).src" :src="avatarOf(record).src" :alt="avatarOf(record).name" cover />
                <span v-else class="mb-text-15">{{ avatarOf(record).letter }}</span>
              </v-avatar>
            </template>
            <div v-if="node.overline !== undefined" class="app-list__overline mb-text-12 text-on-surface-variant">{{ shown(node.overline, record) }}</div>
            <v-list-item-title class="app-list__title">{{ shown(node.title, record) }}</v-list-item-title>
            <v-list-item-subtitle v-if="node.supporting !== undefined" class="app-list__supporting">{{ shown(node.supporting, record) }}</v-list-item-subtitle>
            <template v-if="trailing.text !== undefined || trailing.button || trailing.menu || node.swipe || chevron" #append>
              <span class="d-flex align-center ga-1" @click.stop @pointerdown.stop @keydown.stop>
                <span v-if="trailing.text !== undefined" class="app-list__trailing-text mb-text-12 text-on-surface-variant">{{ shown(trailing.text, record) }}</span>
                <v-btn
                  v-if="trailing.button && ICON_PATHS[trailing.button.icon]"
                  :icon="ICON_PATHS[trailing.button.icon]"
                  :aria-label="trailing.button.label"
                  v-pending="isPending(record, 'button')"
                  variant="text"
                  size="small"
                  @click="run('trailing/button/do', record, 'button')"
                />
                <!-- A text button is Material 3's 40dp one, with its 48dp target and 14px label, never a small 28dp one. -->
                <v-btn v-else-if="trailing.button" variant="text" v-pending="isPending(record, 'button')" @click="run('trailing/button/do', record, 'button')">{{ trailing.button.label }}</v-btn>
                <v-menu v-if="trailing.menu" location="bottom end" content-class="mb-popover">
                  <template #activator="{ props: activator }">
                    <v-btn v-bind="activator" icon="$moreVert" variant="text" size="small" :aria-label="`More actions for ${shown(node.title, record)}`" v-pending="isPending(record, 'menu')" />
                  </template>
                  <!-- Material 3's menu: 48dp items, and a menu of menu items to a screen reader. -->
                  <v-list role="menu" :aria-label="`More actions for ${shown(node.title, record)}`">
                    <v-list-item
                      v-for="(item, place) in trailing.menu"
                      :key="place"
                      role="menuitem"
                      :prepend-icon="ICON_PATHS[item.icon]"
                      :title="item.label"
                      class="app-list__menu-item"
                      @click="run(`trailing/menu/${place}/do`, record, 'menu')"
                    />
                  </v-list>
                </v-menu>
                <MercbotTooltip v-if="node.swipe && swipeIcon" :text="node.swipe.label">
                  <template #default="{ props: tip }">
                    <v-btn
                      v-bind="tip"
                      :icon="swipeIcon"
                      :aria-label="node.swipe.label"
                      v-pending="isPending(record, 'swipe')"
                      variant="text"
                      size="small"
                      class="app-swipe-button"
                      @click="swipeRow(record)"
                    />
                  </template>
                </MercbotTooltip>
                <v-btn v-else-if="node.swipe" variant="text" v-pending="isPending(record, 'swipe')" class="app-swipe-button" @click="swipeRow(record)">{{ node.swipe.label }}</v-btn>
              </span>
              <v-icon v-if="chevron" icon="$chevronRight" color="on-surface-variant" class="app-list__chevron" aria-hidden="true" />
            </template>
          </v-list-item>
        </AppSwipeRow>
      </template>
    </v-list>
    <!-- More than one read holds: Show more reads the next page into the list. How often's soonest groups only (D-164):
         said, never silent. -->
    <div v-if="hasMore" class="app-list__more-row">
      <p class="app-list__count mb-text-12 text-on-surface-variant" role="status" aria-live="polite">{{ rows.length }} of {{ list.total }}</p>
      <v-btn variant="text" prepend-icon="$expand" class="app-list__more" v-pending="list.extending" @click="!list.extending && runtime.showMore(queryName)">Show more</v-btn>
    </div>
    <p v-else-if="!loading && list.total !== null && list.total > rows.length" class="mb-text-12 text-on-surface-variant mt-2 mb-0">The first {{ rows.length }} of {{ list.total }}.</p>
    <p v-else-if="!loading && list.capped" class="mb-text-12 text-on-surface-variant mt-2 mb-0">There are more. Only the {{ EVERY_GROUPS }} soonest are shown.</p>
    <!-- Over the page as every app snackbar is, above a phone's navigation bar and a FAB by the frame's variable
         (--app-snackbar-bottom, useAppPanes.js), 8px clear; Vuetify keeps it clear of the home bar itself. -->
    <v-snackbar v-if="node.swipe" v-model="undo.open" timeout="5000" class="app-snackbar" :style="{ marginBottom: 'calc(8px + var(--app-snackbar-bottom, 0px))' }">
      {{ node.swipe.label }}
      <template v-if="node.swipe.undo" #actions>
        <v-btn variant="text" @click="undoSwipe">Undo</v-btn>
      </template>
    </v-snackbar>
  </div>
</template>

<style scoped>
/* Material 3's list subheader, title-small (14/20, at this guide's 600), on the items' 16px inset. */
.app-list__heading {
  font-size: 14px;
  line-height: 20px;
  font-weight: 600;
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-list--bleed {
  margin-inline: -16px;
}
/* Material 3's list items: 56, 72 and 88 high with one, two and three lines. A two-line item's supporting text takes a
   second line when it wraps, which makes the item 88, a three-line one; it is body-medium, 14/20. */
.app-list__item.v-list-item--one-line {
  min-height: 56px;
  padding-block: 8px;
}
.app-list__item.v-list-item--two-line {
  min-height: 72px;
  padding-block: 12px;
}
.app-list__item.v-list-item--three-line {
  min-height: 88px;
  padding-block: 12px;
}
.app-list__title {
  font-size: 15px;
  line-height: 24px;
}
.app-list__supporting {
  font-size: 14px;
  line-height: 20px;
}
.v-list-item--two-line .app-list__supporting {
  -webkit-line-clamp: 2;
  line-clamp: 2;
  white-space: normal;
}
.app-list__item--done .app-list__title {
  color: rgb(var(--v-theme-on-surface-variant));
  text-decoration: line-through;
}
.app-list__overline,
.app-list__title,
.app-list__trailing-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* Material 3's leading checkbox: its box lines up with the item's 16 px edge and the words start 16 px after it; the
   40 px target reaches past the box on both sides. A list without one, beside a list with one, keeps its room. */
.app-list__checkbox {
  display: inline-flex;
  margin-inline: -8px;
}
.app-list__slot {
  display: inline-block;
  width: 24px;
}
.app-list__chevron {
  margin-inline-start: 4px;
}
.app-list__menu-item {
  min-height: 48px;
}
/* The list's end: how many of how many on the keyline, Show more (a 40dp text button, 48dp target) beside it. */
.app-list__more-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 48px;
  margin-top: 4px;
}
.app-list__count {
  margin: 0;
  font-variant-numeric: tabular-nums;
}
</style>
