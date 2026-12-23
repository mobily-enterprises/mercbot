<script setup>
import { computed, inject, reactive, ref, watch } from "vue";
import { useDisplay, useTheme } from "vuetify";
import AppLife from "./AppLife.vue";
import { lifeScale } from "./appLife.js";
import { chipLook, lookColour, namedColourStyle, rowIconLook, valueChipLook } from "./appColours.js";
import AppSwipeRow from "./AppSwipeRow.vue";
import AppEmpty from "./AppEmpty.vue";
import MercbotTooltip from "@/components/mercbot/MercbotTooltip.vue";
import MercbotMenu from "@/components/mercbot/MercbotMenu.vue";
import AppConfirm from "./AppConfirm.vue";
import AppSelectBar from "./AppSelectBar.vue";
import { useSelectMany } from "./useSelectMany.js";
import { useAsking } from "./useAsking.js";
import { groupRows } from "./appLists.js";
import { bleedsToKeyline, initialOf, itemTap, keepsLeadingSlot, lineCount, listEntries, opensScreen, rowMoves, tickPlace, tickSnackbar, undoWords } from "./appListItems.js";
import { FIELD_REFERENCE, ICON_PATHS, cappedText, dayText, isDay, showValue } from "./appRuntime.js";
import { useRecordPart } from "./appRecordParts.js";
import { useRecordOrder } from "./appRecordOrder.js";
import { APP_PANE_KEY, NO_APP_PANE, destructive } from "./appPanes.js";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { fileUrl } from "@/components/mercbot/filesApi.js";
import { checkboxUndo, firstFile, headingOrder, referencedLook, rowControlName, valueHref } from "@local/apps/shared";
import { linkTarget } from "./appOpenCopyShare.js";

// A Material 3 list (D-167): one, two or three lines an item, under headings, with a leading icon, avatar or checkbox and
// trailing text, chip, button, menu or switch. A tap on the item has one meaning: it opens the item (a chevron when that goes to a
// screen), or, in a checklist without an open, it ticks. The checkbox, the trailing button, the menu and the switch run
// their own steps and never open the item (their taps stop where they are, before the row's). A swipe and its Undo are a table's
// (D-165), and a tap that ended a swipe is no tap (AppSwipeRow). Each runs on the item's row: its record's
// id, or a script's row itself (D-166).
const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true }
});

// The rows a screen's query read, a row's scope and what its steps are sent with, and the empty words, as the record parts
// have them (appRecordParts.js). A list longer than what's shown (its query's page, 100 unless its limit says) ends with
// Show more (`hasMore`), which reads the next page into it, and says how many of how many it shows, to a screen reader
// too as each page comes in.
const { runtime, queryName, rows, loading, list, hasMore, rowScope, sentRow, empty } = useRecordPart(props);
// A list in its own order (D-334, appRecordOrder.js): each row dragged onto another, or moved up and down from its ⋮ menu.
const { orders, canMoveUp, canMoveDown, moveUp, moveDown, rowDrag } = useRecordOrder(props, runtime, { rows, hasMore });
/** @type {{ selected: (node: Record<string, any>, record: Record<string, any>) => boolean }} In a list pane beside the item it opens (list-detail), that item is the selected one. */
const pane = inject(APP_PANE_KEY, NO_APP_PANE);
// Rows picked together (D-334, useSelectMany.js): while selecting, each row leads with its checkbox, a tap picks it, and
// the bar over the list holds the actions; its own controls rest until the selection ends.
const {
  actions: selectActions, selectable, selecting, pickedCount, isPicked, allPicked, startSelecting, stopSelecting, togglePicked, pickAll,
  confirming: confirmingSelected, asking: selectedAsking, question, asksDanger, running: runningSelected, undo: selectedUndo, pressSelected, confirmSelected, undoSelected
} = useSelectMany(props, { runtime, rows, rowScope });

// A plain field reference is shown by the field's type (dates, money, links), as a table's cells are.
function shown(setting, record) {
  const scope = rowScope(record);
  const key = FIELD_REFERENCE.exec(String(setting ?? ""))?.[1];
  const field = key && scope.table?.fields.find((entry) => entry.key === key);
  // A row's line with nothing in it says nothing: never a dash standing for it (D-177, amended).
  if (field) return record[key] === null || record[key] === undefined || record[key] === "" ? "" : showValue(field, record[key]);
  const result = runtime.evaluate(setting, scope);
  if (result === undefined || result === null) return "";
  // A script's day ("2026-12-03") reads as the person's locale writes it, as a date field's does.
  return isDay(result) ? dayText(result) : String(result);
}
// A line that is a plain reference to a phone, email or web address field is a link (D-334): its tap calls, writes or
// opens it, never the item's own.
function hrefOf(setting, record) {
  const key = FIELD_REFERENCE.exec(String(setting ?? ""))?.[1];
  const field = key && rowScope(record).table?.fields.find((entry) => entry.key === key);
  return field ? valueHref(field.type, record[key]) : null;
}
const lines = computed(() => lineCount(props.node));
// A row's overline and supporting text, "" when the list has none or this row's says nothing: then it isn't drawn and
// its item is a line shorter. Each row's supporting text is worked out once a change of the screen's data, however
// often the row asks for it (its lines, whether it shows, its words).
const overlineOf = (record) => (props.node.overline === undefined ? "" : shown(props.node.overline, record));
const supportingTexts = computed(() => new Map(props.node.supporting === undefined ? [] : rows.value.map((record) => [record, shown(props.node.supporting, record)])));
const supportingOf = (record) => supportingTexts.value.get(record) ?? "";
const tap = computed(() => itemTap(props.node));
// A row's trailing end holds its actions or the chevron saying a tap opens it, never both (Material 3): beside a button,
// a menu, a switch or a swipe's button the chevron only crowds the words; the row still opens on a tap.
const chevron = computed(() => opensScreen(props.node) && !props.node.trailing?.button && !props.node.trailing?.menu && !props.node.trailing?.switch && !props.node.swipe && !orders.value);
const checkbox = computed(() => props.node.leading?.checkbox || null);
const checked = (record) => runtime.evaluate(checkbox.value.checked, rowScope(record)) === true;
const trailing = computed(() => props.node.trailing || {});
// A trailing chip's look from its tone, its words or a formula of the row, as a chip part's (appColours.js chipLook): a
// named colour ("Orange") filled with its tonal pair, a tone with its colour and icon. Without a tone, a chip of a choice
// field ("=row.status") takes its value's own look (D-334). Each row's is worked out once a change of the screen's data,
// however often its chip asks for it.
const chipLooks = computed(() => {
  const chip = trailing.value.chip;
  if (!chip) return new Map();
  return new Map(rows.value.map((record) => {
    const scope = rowScope(record);
    const tone = chip.tone === undefined ? undefined : runtime.evaluate(chip.tone, scope);
    return [record, valueChipLook(tone, referencedLook(chip.value, scope.table, record), theme.current.value.dark)];
  }));
});
const chipLookOf = (record) => chipLooks.value.get(record) ?? chipLook(undefined, theme.current.value.dark);
// A leading icon may be a formula of the row giving its name, toned by another (D-334): a green tick when done, an amber
// clock while waiting; a name the platform has no icon for is the neutral dot. A list's one plain icon is the same on
// every row, in on-surface-variant as ever. Each row's is worked out once a change of the screen's data.
const iconLookOf = (record) => {
  const { icon, tone } = props.node.leading;
  const scope = rowScope(record);
  return rowIconLook(runtime.evaluate(icon, scope), tone === undefined ? undefined : runtime.evaluate(tone, scope), theme.current.value.dark);
};
const iconLooks = computed(() => new Map(props.node.leading?.icon === undefined ? [] : rows.value.map((record) => [record, iconLookOf(record)])));
const rowIcon = (record) => iconLooks.value.get(record) ?? iconLookOf(record);
// A trailing button may show on some rows only (its `showIf`, D-171).
const showsButton = (record) => !trailing.value.button?.showIf || runtime.evaluate(trailing.value.button.showIf, rowScope(record)) === true;
// A menu item may too (a choice field's moves, D-334): a row whose items are all hidden has no ⋮.
const showsItem = (item, record) => !item.hidden && (!item.showIf || runtime.evaluate(item.showIf, rowScope(record)) === true);

// An item's life indicator (D-171): its ring leads the item and its words start the second line, in the colour of the
// app's own life scale (appLife.js), from the scheme on show, light or dark: its band by its days left when the list
// gives them (`days`), its arc the share of its life left (`used`).
const theme = useTheme();
const scale = computed(() => (props.node.life ? lifeScale(theme.current.value.colors, theme.current.value.dark) : null));
const lifeOf = (record) => {
  const scope = rowScope(record);
  const days = props.node.life.days === undefined ? null : runtime.evaluate(props.node.life.days, scope);
  return scale.value(runtime.evaluate(props.node.life.used, scope) ?? null, days ?? null);
};
const lifeWords = (record) => shown(props.node.life.label, record);

// One keyline for the screen's words (Material 3): a screen's own list reaches into the screen's margin, so its items'
// words start where the headings, chips and fields do, in a supporting pane too; and a list without a leading control keeps the leading slot when
// another list in its pane has one, so the two lists' words line up (a supporting pane's lists among themselves, a
// dialog's among its own): 40px wide beside an avatar or a life ring, 24px beside an icon or a checkbox.
const bleeds = computed(() => bleedsToKeyline(props.path, runtime.screen?.content));
const keepsSlot = computed(() => keepsLeadingSlot(props.node, props.path, runtime.screen?.content));

// An avatar in the record's own colour (`colour`, a named colour such as the list's "Orange"), else the secondary
// container (appColours.js). A colour of a choice field ("=row.status"), or with none an avatar of one, is its value's own
// colour when its choice has one (D-334).
function avatarStyle(record) {
  const table = rowScope(record).table;
  const setting = props.node.colour ?? props.node.leading?.avatar;
  const colour = lookColour(referencedLook(setting, table, record)) ?? (props.node.colour === undefined ? undefined : shown(props.node.colour, record));
  return colour === undefined ? undefined : namedColourStyle(colour, theme.current.value.dark);
}

// A leading picture: a plain reference to a picture field shows it, and the title's first letter while it has none;
// anything else, its own first letter. A picture that couldn't load (`pictureFailed`, by its file's path) shows the
// letter too, as the gallery's tile does, named for a screen reader as the picture it stands for (`failed`).
const failedPictures = reactive(new Set());
const pictureFailed = (path) => failedPictures.add(path);
function avatarOf(record) {
  const key = FIELD_REFERENCE.exec(String(props.node.leading?.avatar ?? ""))?.[1];
  const field = key && rowScope(record).table?.fields.find((entry) => entry.key === key);
  const picture = field?.type === "image" && runtime.showsPictures ? firstFile(field, record[key]) : null;
  if (picture?.path && !failedPictures.has(picture.path)) return { src: fileUrl(null, picture.path, { download: false, chat: null }), name: picture.name, path: picture.path };
  const letter = initialOf(shown(field?.type === "image" ? props.node.title : props.node.leading.avatar, record));
  return { letter, failed: picture?.path ? `Picture that couldn't load: ${picture.name || shown(props.node.title, record)}` : null };
}

// A compact window (Material 3's, under 600px) has no pointer to hover a tooltip: a row's trailing button says its name.
const display = useDisplay();
const compact = computed(() => display.xs.value);
// A row's actions are named with its item ("Used up: Milk"), as its menu is, so a screen reader hears which row's.
const actionName = (label, record) => rowControlName(label, shown(props.node.title, record));

const groups = computed(() => {
  if (!props.node.groupBy) return [{ heading: null, rows: rows.value }];
  // An empty field shows as a dash; as a heading it is no value, so its items go last under Other, as a table's do. A
  // date's bands come in their own order (headingOrder).
  return groupRows(rows.value, (record) => {
    const heading = shown(props.node.groupBy, record);
    return heading === "—" ? "" : heading;
  }, headingOrder(props.node.groupBy));
});
// The groups' headings and rows as one keyed run: a row changing group moves there, with motion.
const entries = computed(() => listEntries(groups.value));

// A row's move is the list's own FLIP: each row's top read before the screen's data changes (a pre-flush watcher runs
// before anything renders), and after the patch each row that moved slides from where it was, 300ms on Material 3's
// emphasized easing; with reduced motion it jumps. Vue's TransitionGroup measured after a second render in the same
// flush (its own, then again through the list's slot), so a row opened in the Kitchen jumped: it keeps only the fades.
const items = ref(null);
const stillMotion = () => typeof window === "undefined" || !window.matchMedia || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
// The list's element once drawn (an empty or loading list has none, and nothing to move).
const listElement = () => (items.value ? items.value.$el : null);
const rowTops = () => new Map([...(listElement() ? listElement().querySelectorAll("[data-row-key]") : [])].map((el) => [el.dataset.rowKey, el.getBoundingClientRect().top]));
let movingFrom = null;
watch(entries, () => (movingFrom = stillMotion() ? null : rowTops()), { flush: "pre" });
watch(entries, () => {
  if (!movingFrom) return;
  const root = listElement();
  for (const [key, dy] of rowMoves(movingFrom, rowTops())) {
    root?.querySelector(`[data-row-key="${CSS.escape(key)}"]`)?.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 300, easing: "cubic-bezier(0.2, 0, 0, 1)" });
  }
  movingFrom = null;
}, { flush: "post" });

// While a tap's steps run, the control tapped is pending (v-pending): it stays where the keyboard is, takes no second
// press and never fades as a disabled one would; every other control stays usable.
const pending = reactive(new Set());
const control = (record, part) => `${JSON.stringify(sentRow(record))} ${part}`;
const isPending = (record, part) => pending.has(control(record, part));
async function run(place, record, part = place, options = {}) {
  const key = control(record, part);
  if (pending.has(key)) return false;
  pending.add(key);
  try {
    return await runtime.run(`${props.path}/${place}`, { row: sentRow(record), ...options });
  } finally {
    pending.delete(key);
  }
}
// A tick that can be taken back (its undo, or setting back what it set, D-173) says what happened with Undo, as a swipe
// does; an untick is itself the way back.
const tickUndoes = computed(() => Boolean(checkboxUndo(props.node.leading?.checkbox)));
// A tick shows at once, while its steps run, then the row shows what they left. Its checkbox's own input changed with
// the tap, so the box always says the same as that input: a script's rows keep their places (listEntries), and a row
// moving away left its input ticked under the row taking its place, which a tap on it only unticked (the owner's Eggs
// ignored after Milk, on a shop's way round).
const ticks = reactive(new Map());
const shownTicked = (record) => ticks.get(control(record, "checkbox")) ?? checked(record);
async function tick(record) {
  const ticking = !checked(record);
  const place = tickPlace(props.node, !ticking);
  if (!place) return;
  const key = control(record, "checkbox");
  if (pending.has(key)) return;
  ticks.set(key, ticking);
  let said;
  try {
    said = await run(place, record, "checkbox", ticking && tickUndoes.value ? { saysItself: true } : {});
  } finally {
    ticks.delete(key);
  }
  const snackbar = ticking ? tickSnackbar(props.node, said, shown(props.node.title, record)) : null;
  if (snackbar) Object.assign(undo, { open: true, row: sentRow(record), ...snackbar });
}
function tapItem(record) {
  if (selecting.value) togglePicked(record);
  else if (tap.value === "open") run("onOpen", record);
  else if (tap.value === "tick") tick(record);
}

// A swipe, also a button on the item for a mouse or keyboard: an icon button named by its label, with it as its tooltip,
// at every width (Material 3's row actions are trailing icon buttons); a swipe without an icon keeps its label as words.
const swipeIcon = computed(() => ICON_PATHS[props.node.swipe?.icon] || null);
// The snackbar after a swipe, or after a trailing button that can be undone (D-171): what happened, in the steps' own
// notify ("Milk marked used up") or the action and its item, and Undo running its `undo` on the same row. It says the
// notify itself, so the frame's snackbar doesn't say it too.
const undo = reactive({ open: false, row: null, label: "", place: "" });
async function swipeRow(record) {
  const said = await run("swipe/do", record, "swipe", { saysItself: true });
  if (said) Object.assign(undo, { open: true, row: sentRow(record), label: undoWords(said, props.node.swipe.label, shown(props.node.title, record)), place: props.node.swipe.undo ? "swipe/undo" : "" });
}
async function pressButton(record) {
  const button = trailing.value.button;
  const said = await run("trailing/button/do", record, "button", { saysItself: Boolean(button.undo) });
  if (said && button.undo) Object.assign(undo, { open: true, row: sentRow(record), label: undoWords(said, button.label, shown(props.node.title, record)), place: "trailing/button/undo" });
}
// An on/off setting at the row's end (Material 3's switch): a flip saves at once, running its `do` on the row (whose steps
// read the row to know which way it goes, "=row.on != true"), and shows the new state while they run, as a tick does;
// then the snackbar says what happened ("Turned on: Reminders", or its label's "Email off: Reminders", or the steps' own
// notify) with Undo running its `undo` on the same row.
const switchOn = (record) => runtime.evaluate(trailing.value.switch.checked, rowScope(record)) === true;
const flips = reactive(new Map());
const shownOn = (record) => flips.get(control(record, "switch")) ?? switchOn(record);
// It is named as the row's other actions are ("Email: Reminders"), or by the row's title alone when it has no label.
const switchName = (record) => actionName(trailing.value.switch.label, record) || "On or off";
async function flipSwitch(record) {
  const key = control(record, "switch");
  if (pending.has(key)) return;
  const turning = !switchOn(record);
  flips.set(key, turning);
  let said;
  try {
    said = await run("trailing/switch/do", record, "switch", { saysItself: true });
  } finally {
    flips.delete(key);
  }
  const { label } = trailing.value.switch;
  const words = label ? `${label} ${turning ? "on" : "off"}` : `Turned ${turning ? "on" : "off"}`;
  if (said) Object.assign(undo, { open: true, row: sentRow(record), label: undoWords(said, words, shown(props.node.title, record)), place: "trailing/switch/undo" });
}
// A row's menu item that puts a record away is in error (Material 3's menus), and one with `confirm` asks first in its own
// words, a formula of the row, in Material 3's basic dialog (AppConfirm), then runs its steps on that row.
const { asking, confirming, ask } = useAsking();
function pressMenuItem(item, place, record, opener) {
  if (item.confirm) ask({ item, place, record }, opener);
  else run(`trailing/menu/${place}/do`, record, "menu");
}
const confirmed = () => run(`trailing/menu/${asking.value.place}/do`, asking.value.record, "menu");
function undoLast() {
  undo.open = false;
  runtime.run(`${props.path}/${undo.place}`, { row: undo.row });
}
</script>

<template>
  <div class="app-list">
    <div v-if="loading" aria-busy="true">
      <v-skeleton-loader v-for="index in 3" :key="index" :type="lines === 'one' ? 'list-item' : 'list-item-two-line'" />
    </div>
    <AppEmpty v-else-if="!rows.length" :icon="empty.icon" :text="empty.text" :action="empty.clear ? 'Clear filters' : ''" @act="runtime.clearFilters(queryName)" />
    <AppSelectBar
      v-if="selectable && selecting && rows.length"
      :count="pickedCount"
      :actions="selectActions"
      :all-picked="allPicked"
      :running="runningSelected"
      @close="stopSelecting"
      @all="pickAll"
      @press="pressSelected"
    />
    <div v-else-if="selectable && !loading && rows.length" class="app-list__select">
      <v-btn variant="text" prepend-icon="$check" @click="startSelecting">Select</v-btn>
    </div>
    <v-list v-if="!loading && rows.length" ref="items" :lines="lines" bg-color="transparent" class="app-list__items py-0" :class="{ 'app-list--bleed': bleeds }">
      <!-- One keyed run of headings and rows: a row that changes group moves there, one that leaves fades as the rest
           close up (FLIP, transform and opacity only), and with reduced motion each jumps. -->
      <TransitionGroup name="app-list-row" move-class="app-list-row-still">
        <template v-for="entry in entries" :key="entry.key">
          <v-list-subheader v-if="entry.heading !== undefined" :data-row-key="entry.key" class="app-list__heading">{{ entry.heading }}</v-list-subheader>
          <AppSwipeRow
            v-else
            :data-row-key="entry.key"
            tag="div"
            :swipes="Boolean(node.swipe)"
            :icon="swipeIcon"
            :label="node.swipe?.label || ''"
            :holding="isPending(entry.record, 'swipe')"
            v-bind="rowDrag(entry.record)"
            @swipe="swipeRow(entry.record)"
            @click="tapItem(entry.record)"
          >
            <v-list-item
              :lines="lineCount(node, Boolean(overlineOf(entry.record)), Boolean(supportingOf(entry.record)))"
              :link="Boolean(tap)"
              :active="pane.selected(node, entry.record) || (selecting && isPicked(entry.record))"
              class="app-list__item"
              :class="{ 'app-list__item--done': checkbox && shownTicked(entry.record) }"
            >
              <template v-if="node.leading || node.life || keepsSlot || selecting" #prepend>
                <!-- Vuetify's spacer puts the words 16px after a leading part: Material 3's 72px for a 40px ring or
                     avatar, 56px for a 24px icon. While picking rows, each leads with its checkbox, its own target. -->
                <span v-if="selecting" class="app-list__checkbox" @click.stop @pointerdown.stop @keydown.stop>
                  <v-checkbox-btn
                    :model-value="isPicked(entry.record)"
                    :aria-label="`Select ${shown(node.title, entry.record)}`"
                    color="primary"
                    @update:model-value="togglePicked(entry.record)"
                  />
                </span>
                <AppLife v-else-if="node.life" :shade="lifeOf(entry.record)" />
                <span v-else-if="keepsSlot" class="app-list__slot" :class="{ 'app-list__slot--wide': keepsSlot === 40 }" aria-hidden="true" />
                <!-- The checkbox is its own target: its tap ticks and never reaches the item. -->
                <span v-else-if="checkbox" class="app-list__checkbox" @click.stop @pointerdown.stop @keydown.stop>
                  <v-checkbox-btn
                    :model-value="shownTicked(entry.record)"
                    v-pending="isPending(entry.record, 'checkbox')"
                    :disabled="checked(entry.record) && !tickUndoes"
                    :aria-label="`${shownTicked(entry.record) ? 'Untick' : 'Tick'} ${shown(node.title, entry.record)}`"
                    color="primary"
                    @update:model-value="tick(entry.record)"
                  />
                </span>
                <v-icon v-else-if="node.leading.icon" :icon="rowIcon(entry.record).icon" :color="rowIcon(entry.record).color" :style="rowIcon(entry.record).style" />
                <v-avatar v-else :color="avatarStyle(entry.record) ? undefined : 'secondary-container'" :style="avatarStyle(entry.record)" size="40">
                  <v-img v-if="avatarOf(entry.record).src" :src="avatarOf(entry.record).src" :alt="avatarOf(entry.record).name" cover @error="pictureFailed(avatarOf(entry.record).path)" />
                  <span v-else class="mb-text-15" :role="avatarOf(entry.record).failed ? 'img' : undefined" :aria-label="avatarOf(entry.record).failed || undefined">{{ avatarOf(entry.record).letter }}</span>
                </v-avatar>
              </template>
              <div v-if="overlineOf(entry.record)" class="app-list__overline mb-text-12 text-on-surface-variant"><a v-if="hrefOf(node.overline, entry.record)" :href="hrefOf(node.overline, entry.record)" v-bind="linkTarget(hrefOf(node.overline, entry.record))" class="app-list__link" @click.stop @pointerdown.stop>{{ overlineOf(entry.record) }}</a><template v-else>{{ overlineOf(entry.record) }}</template></div>
              <v-list-item-title class="app-list__title"><a v-if="hrefOf(node.title, entry.record)" :href="hrefOf(node.title, entry.record)" v-bind="linkTarget(hrefOf(node.title, entry.record))" class="app-list__link" @click.stop @pointerdown.stop>{{ shown(node.title, entry.record) }}</a><template v-else>{{ shown(node.title, entry.record) }}</template></v-list-item-title>
              <v-list-item-subtitle v-if="node.life" class="app-list__supporting app-list__supporting--life">
                <span class="app-life__words" :style="{ color: lifeOf(entry.record).color }">{{ lifeWords(entry.record) }}</span>
                <template v-if="supportingOf(entry.record)"> · <a v-if="hrefOf(node.supporting, entry.record)" :href="hrefOf(node.supporting, entry.record)" v-bind="linkTarget(hrefOf(node.supporting, entry.record))" class="app-list__link" @click.stop @pointerdown.stop>{{ supportingOf(entry.record) }}</a><template v-else>{{ supportingOf(entry.record) }}</template></template>
              </v-list-item-subtitle>
              <v-list-item-subtitle v-else-if="supportingOf(entry.record)" class="app-list__supporting"><a v-if="hrefOf(node.supporting, entry.record)" :href="hrefOf(node.supporting, entry.record)" v-bind="linkTarget(hrefOf(node.supporting, entry.record))" class="app-list__link" @click.stop @pointerdown.stop>{{ supportingOf(entry.record) }}</a><template v-else>{{ supportingOf(entry.record) }}</template></v-list-item-subtitle>
              <template v-if="!selecting && (trailing.text !== undefined || trailing.chip || trailing.button || trailing.menu || trailing.switch || node.swipe || chevron || orders)" #append>
                <!-- Each action's button is 40px with a 48px target, 8px apart, so the targets meet and never overlap. -->
                <span class="app-list__actions d-flex align-center ga-2" @click.stop @pointerdown.stop @keydown.stop>
                  <span v-if="trailing.text !== undefined" class="app-list__trailing-text mb-text-12 text-on-surface-variant">{{ shown(trailing.text, entry.record) }}</span>
                  <!-- A row's status in colour (D-177, amended): a tonal chip, its icon by its tone, its words always shown. -->
                  <v-chip
                    v-if="trailing.chip && shown(trailing.chip.value, entry.record)"
                    :variant="chipLookOf(entry.record).variant"
                    :style="chipLookOf(entry.record).style"
                    :color="chipLookOf(entry.record).color"
                    :prepend-icon="chipLookOf(entry.record).icon"
                    class="app-list__chip"
                  >{{ shown(trailing.chip.value, entry.record) }}</v-chip>
                  <!-- On a compact window, where nothing hovers, a trailing button says its name: Material 3's tonal button. -->
                  <v-btn
                    v-if="trailing.button && ICON_PATHS[trailing.button.icon] && showsButton(entry.record) && compact"
                    :aria-label="actionName(trailing.button.label, entry.record)"
                    v-pending="isPending(entry.record, 'button')"
                    variant="tonal"
                    color="secondary"
                    class="app-list__action app-list__action--labelled"
                    @click="pressButton(entry.record)"
                  >{{ trailing.button.label }}</v-btn>
                  <MercbotTooltip v-else-if="trailing.button && ICON_PATHS[trailing.button.icon] && showsButton(entry.record)" :text="trailing.button.label">
                    <template #default="{ props: tip }">
                      <v-btn
                        v-bind="tip"
                        :icon="ICON_PATHS[trailing.button.icon]"
                        :aria-label="actionName(trailing.button.label, entry.record)"
                        v-pending="isPending(entry.record, 'button')"
                        variant="text"
                        size="small"
                        class="app-list__action"
                        @click="pressButton(entry.record)"
                      />
                    </template>
                  </MercbotTooltip>
                  <!-- A text button is Material 3's 40dp one, with its 48dp target and 14px label, never a small 28dp one. -->
                  <v-btn
                    v-else-if="trailing.button && !ICON_PATHS[trailing.button.icon] && showsButton(entry.record)"
                    variant="text"
                    :aria-label="actionName(trailing.button.label, entry.record)"
                    v-pending="isPending(entry.record, 'button')"
                    class="app-list__action"
                    @click="pressButton(entry.record)"
                  >{{ trailing.button.label }}</v-btn>
                  <MercbotMenu v-if="trailing.menu?.some((item) => showsItem(item, entry.record)) || orders" location="bottom end">
                    <template #activator="{ props: activator }">
                      <v-btn v-bind="activator" icon="$moreVert" variant="text" size="small" class="app-list__action" :aria-label="`More actions for ${shown(node.title, entry.record)}`" v-pending="isPending(entry.record, 'menu')" />
                    </template>
                    <!-- Material 3's menu: 48dp items, and a menu of menu items to a screen reader, named by its button. -->
                    <template #default="{ menu, opener }">
                      <v-list v-bind="menu">
                        <template v-for="(item, place) in trailing.menu" :key="place">
                          <v-list-item
                            v-if="showsItem(item, entry.record)"
                            role="menuitem"
                            :prepend-icon="ICON_PATHS[item.icon]"
                            :title="item.label"
                            :base-color="destructive(item.do) ? 'error' : undefined"
                            class="app-list__menu-item"
                            @click="pressMenuItem(item, place, entry.record, opener)"
                          />
                        </template>
                        <!-- In its own order, the keyboard's and a phone's way to move the row a place (D-334). -->
                        <v-list-item v-if="canMoveUp(entry.record)" role="menuitem" prepend-icon="$arrowup" title="Move up" class="app-list__menu-item" @click="moveUp(entry.record)" />
                        <v-list-item v-if="canMoveDown(entry.record)" role="menuitem" prepend-icon="$arrowdown" title="Move down" class="app-list__menu-item" @click="moveDown(entry.record)" />
                      </v-list>
                    </template>
                  </MercbotMenu>
                  <!-- Its drag handle (Material 3's drag indicator): the row is dragged by it, or anywhere; the menu moves it too. -->
                  <v-icon v-if="orders" icon="$dragIndicator" color="on-surface-variant" class="app-list__handle" aria-hidden="true" />
                  <!-- Material 3's switch (inset, primary when on), named by its label and the row's title. Compact, its
                       40px box fits a one-line row's 56px; its 48dp target is the material layer's at every density. -->
                  <v-switch
                    v-if="trailing.switch"
                    :model-value="shownOn(entry.record)"
                    v-pending="isPending(entry.record, 'switch')"
                    :aria-label="switchName(entry.record)"
                    role="switch"
                    inset
                    color="primary"
                    density="compact"
                    hide-details
                    class="app-list__switch"
                    @update:model-value="flipSwitch(entry.record)"
                  />
                  <MercbotTooltip v-if="node.swipe && swipeIcon" :text="node.swipe.label">
                    <template #default="{ props: tip }">
                      <v-btn
                        v-bind="tip"
                        :icon="swipeIcon"
                        :aria-label="actionName(node.swipe.label, entry.record)"
                        v-pending="isPending(entry.record, 'swipe')"
                        variant="text"
                        size="small"
                        class="app-list__action app-swipe-button"
                        @click="swipeRow(entry.record)"
                      />
                    </template>
                  </MercbotTooltip>
                  <v-btn v-else-if="node.swipe" variant="text" :aria-label="actionName(node.swipe.label, entry.record)" v-pending="isPending(entry.record, 'swipe')" class="app-list__action app-swipe-button" @click="swipeRow(entry.record)">{{ node.swipe.label }}</v-btn>
                </span>
                <v-icon v-if="chevron" icon="$chevronRight" color="on-surface-variant" class="app-list__chevron" aria-hidden="true" />
              </template>
            </v-list-item>
          </AppSwipeRow>
        </template>
      </TransitionGroup>
    </v-list>
    <!-- More than one read holds: Show more reads the next page into the list. A grouped query's first groups only
         (D-164, cappedText): said, never silent. -->
    <div v-if="hasMore" class="app-list__more-row">
      <p class="app-list__count mb-text-12 text-on-surface-variant" role="status" aria-live="polite">{{ rows.length }} of {{ list.total }}</p>
      <v-btn variant="text" prepend-icon="$expand" class="app-list__more" v-pending="list.extending" @click="!list.extending && runtime.showMore(queryName)">Show more</v-btn>
    </div>
    <p v-else-if="!loading && list.capped" class="mb-text-12 text-on-surface-variant mt-2 mb-0">{{ cappedText(runtime.screen.data?.[queryName]) }}</p>
    <AppConfirm
      v-if="trailing.menu?.some((item) => item.confirm)"
      v-model="confirming"
      :title="asking ? String(runtime.evaluate(asking.item.confirm, rowScope(asking.record)) ?? '') : ''"
      :confirm-label="asking ? asking.item.label : ''"
      :danger="Boolean(asking && destructive(asking.item.do))"
      @confirm="confirmed"
    />
    <!-- A selection's action that asks first, in its own words worked out for the rows picked (D-334). -->
    <AppConfirm
      v-if="selectActions.some((action) => action.confirm)"
      v-model="confirmingSelected"
      :title="question"
      :confirm-label="confirmingSelected ? selectedAsking.label : ''"
      :danger="asksDanger"
      @confirm="confirmSelected"
    />
    <v-snackbar v-if="selectActions.some((action) => action.undo)" v-model="selectedUndo.open" timeout="5000" class="app-snackbar" :style="{ marginBottom: 'calc(8px + var(--app-snackbar-bottom, 0px))' }">
      {{ selectedUndo.label }}
      <template #actions>
        <v-btn variant="text" @click="undoSelected">Undo</v-btn>
      </template>
    </v-snackbar>
    <!-- Over the page as every app snackbar is, above a phone's navigation bar and a FAB by the frame's variable
         (--app-snackbar-bottom, useAppPanes.js), 8px clear; Vuetify keeps it clear of the home bar itself. -->
    <v-snackbar v-if="node.swipe || trailing.button?.undo || trailing.switch || tickUndoes" v-model="undo.open" timeout="5000" class="app-snackbar" :style="{ marginBottom: 'calc(8px + var(--app-snackbar-bottom, 0px))' }">
      {{ undo.label }}
      <!-- Undo only when what just ran has a way back: a swipe without undo steps beside a button with them says what
           happened and nothing more, never an Undo that does nothing. -->
      <template v-if="undo.place" #actions>
        <v-btn variant="text" @click="undoLast">Undo</v-btn>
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
/* Material 3's list items: 56, 72 and 88 high with one, two and three lines, and taller as long words wrap (D-279). The
   supporting text is body-medium, 14/20. */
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
/* A line's link (D-334) reads as one: the primary colour, underlined, as Material 3's inline links are. */
.app-list__link {
  color: rgb(var(--v-theme-primary));
  text-decoration: underline;
}
.app-list__title {
  font-size: 15px;
  line-height: 24px;
}
.app-list__supporting {
  font-size: 14px;
  line-height: 20px;
}
/* An item's life words (D-171): the indicator's colour, at 600, so they read as its value, not its caption. */
.app-life__words {
  font-weight: 600;
}
.app-list__item--done .app-list__title {
  color: rgb(var(--v-theme-on-surface-variant));
  text-decoration: line-through;
}
/* An item's words wrap and are never cut short (D-279): a quiz's long answer, a long name, the supporting text and the
   life words take as many lines as they need, the item growing with them. Vuetify's own layer draws a title on one line
   ending in "…" and clamps the supporting text to the item's lines; these plain rules win over any layer. A word longer
   than the line (a link) breaks rather than being clipped by the item's hidden overflow. */
.app-list__overline,
.app-list__title,
.app-list__supporting {
  white-space: normal;
  text-overflow: clip;
  -webkit-line-clamp: unset;
  line-clamp: none;
  overflow-wrap: anywhere;
}
/* A trailing figure is short ("2", "Tue"); a long one wraps in its own narrow column, ending where the row does, rather
   than being cut or pushing the row off the screen. */
.app-list__trailing-text {
  max-inline-size: 12em;
  text-align: end;
  white-space: normal;
  text-overflow: clip;
  -webkit-line-clamp: unset;
  line-clamp: none;
  overflow-wrap: anywhere;
}
/* The leading badge stays beside the first line however many lines the words take (D-279): a one-line item's leading
   and trailing parts sit at its top in a 40px box, centred in it, and its words 8px down, so the first line's middle is
   the badge's; drawn on one line the item is Material 3's 56px with everything centred, as before. A two-line item's
   parts sit in the top 48px, where its two lines are; a three-line item's are already at its top (Vuetify). */
.app-list__item.v-list-item--one-line :deep(.v-list-item__prepend),
.app-list__item.v-list-item--one-line :deep(.v-list-item__append) {
  align-self: start;
  min-height: 40px;
}
.app-list__item.v-list-item--one-line :deep(.v-list-item__content) {
  align-self: start;
  padding-block: 8px;
}
.app-list__item.v-list-item--two-line :deep(.v-list-item__prepend),
.app-list__item.v-list-item--two-line :deep(.v-list-item__append) {
  align-self: start;
  min-height: 48px;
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
/* Beside a list of avatars or life rings, the slot is theirs, 40px, so the words start 72px in on both lists. */
.app-list__slot--wide {
  width: 40px;
}
/* A row's switch keeps its own width at the row's end, never stretching into the words. */
.app-list__switch {
  flex: none;
}
.app-list__chevron {
  margin-inline-start: 4px;
}
/* A trailing action's target reaches 4px past its 40px button: 48px, Material 3's least, and with 8px between buttons
   the targets meet and never overlap. */
.app-list__action {
  position: relative;
  overflow: visible;
}
.app-list__action::after {
  content: "";
  position: absolute;
  inset: -4px;
}
/* Material 3's icon button: a 24px icon in its 40px button, as the app bar's are. */
.app-list__action :deep(.v-icon) {
  font-size: 24px;
}
/* A compact window's labelled trailing button: Material 3's small button, 16px in, so the row's words keep their room. */
.app-list__action--labelled {
  padding-inline: 16px;
}
/* A row stops at 840px (Material 3's widest body column), so on a wide window its actions stay near its words. */
.app-list__items {
  position: relative;
  max-width: 840px;
}
/* A row that comes fades in; one that leaves fades out of the flow as the rows under it close up (the list's own FLIP
   slides them, and a row that changes group); transform and opacity only; with reduced motion each jumps. */
.app-list-row-enter-active,
.app-list-row-leave-active {
  transition: opacity 200ms linear;
}
.app-list-row-enter-from,
.app-list-row-leave-to {
  opacity: 0;
}
.app-list-row-leave-active {
  position: absolute;
  inset-inline: 0;
}
@media (prefers-reduced-motion: reduce) {
  .app-list-row-enter-active,
  .app-list-row-leave-active {
    transition: none;
  }
}
.app-list__menu-item {
  min-height: 48px;
}
/* A row in its own order is picked up to be moved: its handle says so to the pointer. */
.app-list__handle {
  cursor: grab;
}
/* The list's end: how many of how many on the keyline, Show more (a 40dp text button, 48dp target) beside it. */
/* Select sits at the list's end edge, over its first row, a text button on the 8px grid. */
.app-list__select {
  display: flex;
  justify-content: flex-end;
  margin-bottom: 4px;
}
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
