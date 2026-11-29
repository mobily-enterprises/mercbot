<script setup>
import { computed, inject, reactive } from "vue";
import { useDisplay } from "vuetify";
import AppSwipeRow from "./AppSwipeRow.vue";
import AppEmpty from "./AppEmpty.vue";
import { groupRows } from "./appLists.js";
import { initialOf, itemTap, lineCount, opensScreen, tickPlace } from "./appListItems.js";
import { FIELD_REFERENCE, ICON_PATHS, showValue } from "./appRuntime.js";
import { APP_SCREEN_KEY } from "./screenKeys.js";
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
const queryName = computed(() => runtime.referenced(props.node.rows));
const rows = computed(() => (Array.isArray(runtime.data[queryName.value]) ? runtime.data[queryName.value] : []));
const loading = computed(() => Boolean(queryName.value) && runtime.loading.has(queryName.value));
const list = computed(() => runtime.lists?.[queryName.value] || { total: null, capped: false });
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

const run = (place, record) => runtime.run(`${props.path}/${place}`, { row: sentRow(record) });
function tick(record) {
  const place = tickPlace(props.node, checked(record));
  if (place) run(place, record);
}
function tapItem(record) {
  if (tap.value === "open") run("onOpen", record);
  else if (tap.value === "tick") tick(record);
}

// A swipe, also a button on the item for a mouse or keyboard; on a phone, where the swipe is the way, just its icon.
const { smAndDown } = useDisplay();
const swipeIconOnly = computed(() => smAndDown.value && Boolean(ICON_PATHS[props.node.swipe?.icon]));
const undo = reactive({ open: false, row: null });
async function swipeRow(record) {
  if (await run("swipe/do", record)) Object.assign(undo, { open: true, row: sentRow(record) });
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
    <v-list v-else :lines="lines" bg-color="transparent" class="py-0">
      <template v-for="group in groups" :key="group.heading ?? ''">
        <v-list-subheader v-if="group.heading !== null" class="app-list__heading">{{ group.heading }}</v-list-subheader>
        <AppSwipeRow v-for="(record, index) in group.rows" :key="record.id ?? index" tag="div" :swipes="Boolean(node.swipe)" @swipe="swipeRow(record)" @click="tapItem(record)">
          <v-list-item
            :link="Boolean(tap)"
            class="app-list__item"
            :class="{ 'app-list__item--done': checkbox && checked(record) }"
          >
            <template v-if="node.leading" #prepend>
              <!-- The checkbox is its own target: its tap ticks and never reaches the item. -->
              <span v-if="checkbox" class="app-list__checkbox" @click.stop @pointerdown.stop @keydown.stop>
                <v-checkbox-btn
                  :model-value="checked(record)"
                  :disabled="runtime.busy.value || (checked(record) && !node.leading.checkbox.undo)"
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
                  :disabled="runtime.busy.value"
                  variant="text"
                  size="small"
                  @click="run('trailing/button/do', record)"
                />
                <v-btn v-else-if="trailing.button" variant="text" size="small" :disabled="runtime.busy.value" @click="run('trailing/button/do', record)">{{ trailing.button.label }}</v-btn>
                <v-menu v-if="trailing.menu" location="bottom end" content-class="mb-popover">
                  <template #activator="{ props: activator }">
                    <v-btn v-bind="activator" icon="$moreVert" variant="text" size="small" :aria-label="`More actions for ${shown(node.title, record)}`" :disabled="runtime.busy.value" />
                  </template>
                  <v-list density="compact">
                    <v-list-item
                      v-for="(item, place) in trailing.menu"
                      :key="place"
                      :prepend-icon="ICON_PATHS[item.icon]"
                      :title="item.label"
                      class="mb-text-13"
                      @click="run(`trailing/menu/${place}/do`, record)"
                    />
                  </v-list>
                </v-menu>
                <v-btn
                  v-if="node.swipe && swipeIconOnly"
                  :icon="ICON_PATHS[node.swipe.icon]"
                  :aria-label="node.swipe.label"
                  :disabled="runtime.busy.value"
                  variant="text"
                  size="small"
                  class="app-swipe-button"
                  @click="swipeRow(record)"
                />
                <v-btn v-else-if="node.swipe" variant="text" size="small" :prepend-icon="ICON_PATHS[node.swipe.icon]" :disabled="runtime.busy.value" class="app-swipe-button" @click="swipeRow(record)">{{ node.swipe.label }}</v-btn>
              </span>
              <v-icon v-if="chevron" icon="$chevronRight" color="on-surface-variant" class="app-list__chevron" aria-hidden="true" />
            </template>
          </v-list-item>
        </AppSwipeRow>
      </template>
    </v-list>
    <!-- More than one read holds, or how often's soonest groups only (D-164): said, never silent. -->
    <p v-if="!loading && list.total !== null && list.total > rows.length" class="mb-text-12 text-on-surface-variant mt-2 mb-0">The first {{ rows.length }} of {{ list.total }}.</p>
    <p v-else-if="!loading && list.capped" class="mb-text-12 text-on-surface-variant mt-2 mb-0">There are more. Only the {{ EVERY_GROUPS }} soonest are shown.</p>
    <v-snackbar v-if="node.swipe" v-model="undo.open" timeout="5000">
      {{ node.swipe.label }}
      <template v-if="node.swipe.undo" #actions>
        <v-btn variant="text" @click="undoSwipe">Undo</v-btn>
      </template>
    </v-snackbar>
  </div>
</template>

<style scoped>
.app-list__heading {
  font-size: 12px;
  font-weight: 600;
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-list__title {
  font-size: 15px;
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
   40 px target reaches past the box on both sides. */
.app-list__checkbox {
  display: inline-flex;
  margin-inline: -8px;
}
.app-list__chevron {
  margin-inline-start: 4px;
}
</style>
