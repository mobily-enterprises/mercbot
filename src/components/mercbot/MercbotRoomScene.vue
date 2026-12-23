<script setup>
import { computed, onBeforeUnmount, provide, reactive, ref, useId, watch } from "vue";
import { ROOM_SCENES } from "@/theme/palettes.js";
import { startFolder } from "../files/filePlaces.js";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotInvitedFigure from "./MercbotInvitedFigure.vue";
import MercbotScreenSlot from "./MercbotScreenSlot.vue";
import MercbotTappable from "./MercbotTappable.vue";
import { chatRights } from "./chatMenus.js";
import { chatsApi } from "./chatsApi.js";
import { carriesFiles } from "./fileDrop.js";
import { filesApi } from "./filesApi.js";
import { firstLookGlints, firstLookLength } from "./firstLookHints.js";
import { EASE, MOTION, roomEntryShort } from "./morph.js";
import { useWaitingFigures } from "./roomInvitations.js";
import { useScenePan } from "./useScenePan.js";
import { watchArrivals } from "./arrivals.js";
import { PHONE_WIDTH, castPlaces, sceneCast, sceneOfChat } from "./roomScenes.js";
import { LABELS_MS, SCREEN_SLOT, TAPPABLE_HOST, peekHost, primaryActionOf, sceneThings, tappableLabel, thingLabels } from "./tappables.js";

// A room in amazing mode (D-322; the owner, 21 Dec 2026: "going into a room must be as much animation as we can get, as
// cheap as possible. It needs to LOOK like a room, with the people in it"): the place its name suggests (roomScenes.js),
// drawn in code, with who's in it standing at the front, the home's Mercbot first as the one who walked them in. Going in,
// two doors slide open, the place settles, Mercbot flies in from where it was (mercbotFlight.js) and everyone else steps
// in one after another; then the place lives on its own: rain
// and a flying car in the neon city, steam in the kitchen, flowers in the breeze, a lamp's glow, clouds past the window.
// A chat of two people is a quiet corner (the plan's 3.14, D-117): two armchairs and a plant, Mercbot not in it but a
// shape waiting behind the closed door's glass, shifting now and then. A room put in the attic (archived) is the same
// place in sepia, as an old photograph.
//
// Cheap, as the cloud above the chat is: the place is one still drawing, and every part that moves is a small layer of
// its own that the browser's compositor moves (transform and opacity only), so nothing is drawn again while it plays. The
// world is a fixed 1200 by 240 pixels, centred, so each layer sits at plain pixels; a narrower screen sees its middle. A
// hidden tab pauses it all (mb-motion-paused), and reduced motion keeps it still.
//
// Its things are buttons (design P4, 4.2; tappables.js): the door, the computer's screen around the fixed screen slot
// (and its remote, where there's a counter or a table for it), the filing cabinet, the clock, the notice board, the lamp,
// the name sign and the "+" at the end of who's there, each drawn in the scene's style inside its own button
// (MercbotTappable.vue), so only the one tapped moves. They share one peek, and what one does goes up as the scene's
// `act`, `{ thing, action, place }`, for the shell to do.
//
// Who stands in it are buttons too (P5, item 30): Mercbot is his menu, as everywhere; anyone else a `figure`, peeking
// with their card, a message and the likeliest next step (tappables.js), what they do going up with `member`, who it
// is; a star stands over the room's leader, and a file dropped on a bot goes up as its `knowledge` action, with the
// `files`, for the shell to offer as a card ("Add to knowledge?"). Mercbot standing there opens his menu at the first
// tap, as everywhere (his menu is his peek).
//
// What the cabinet, the clock and the notice board hold is read the first time each peeks in a room (item 29), so an
// empty one's peek says so ("Nothing pinned yet…"). On a device's first room its things glint together, each a halo
// starting 300 ms after the one before (firstLookHints.js); where motion is reduced their labels show instead. A long
// press on an empty part of the picture shows every thing's label for three seconds.
//
// On a phone (item 10, plan-review gap 3) the world can be dragged sideways (one transform, as far as its edges) and
// settles back eight seconds later; at most four stand, with the "+" in view (castPlaces); and while the person types or
// reads back, or the screen is short, the header shrinks it to a 72 px band (`band`): the name sign, a small Mercbot,
// the leader and the computer's screen in a row, the whole picture's things and cast hidden (not removed, so nothing
// steps in again as it grows back).
const props = defineProps({
  chat: { type: Object, required: true },
  me: { type: String, default: "" },
  title: { type: String, default: "" },
  // The scene to draw in place of the one the chat suggests (roomScenes.js sceneOfChat), "" for that one.
  scene: { type: String, default: "" },
  // The home's main bot, Mercbot, as its face is drawn above the chat, and what it's doing.
  guide: { type: Object, default: null },
  state: { type: String, default: "idle" },
  // Whether the person is one of the home's owners or admins, who manage every room (chatRights).
  manages: { type: Boolean, default: false },
  // What glints (a first visit showing the person what they can tap): a list of kinds, glinting together 300 ms apart,
  // or one kind at a time, each named joining those still glinting; "" names none (and cuts none short).
  glint: { type: [String, Array], default: "" },
  // The header's 72 px band in place of the whole picture.
  band: { type: Boolean, default: false },
  // How wide it is drawn, in px: how many stand (castPlaces) and how far the world drags.
  width: { type: Number, default: 1200 },
  // The ids of the room's bots at work now: their peek offers Stop.
  working: { type: Array, default: () => [] }
});
const emit = defineEmits(["act"]);

const uid = useId().replace(/[^\w-]/gu, "");
const scene = computed(() => (ROOM_SCENES[props.scene] ? props.scene : sceneOfChat(props.chat, props.title)));
const c = computed(() => ROOM_SCENES[scene.value]);
const invited = useWaitingFigures(() => props.chat, () => props.manages); // invited, not joined yet (J10, roomInvitations.js)
const cast = computed(() => sceneCast({ chat: props.chat, me: props.me, guide: props.guide, scene: scene.value,
  places: castPlaces(props.width), working: props.working, invited: invited.value }));
// Its things, where they are, and what the person may do with them.
const host = reactive(peekHost());
provide(TAPPABLE_HOST, host);
// What the cabinet, the clock and the notice board hold (`counts`, tappables.js), so an empty one's peek says so: each
// read the first time its thing peeks in this room, not as the room draws, and kept while it's drawn here. A read that
// failed is asked again at the next peek; meanwhile the peek says what the thing is for.
const COUNTED = Object.freeze({ cabinet: "files", clock: "tasks", board: "pinned" });
const botIdsOf = (chat) => (chat.bots || []).map((bot) => String(bot.botId));
const READ_COUNT = Object.freeze({
  // The room's own folder, as its Files tab opens it (FileBrowser.vue).
  files: async (chat) => {
    const first = startFolder({ chat, chatBotId: botIdsOf(chat)[0] ?? null });
    return ((await filesApi.list(first.botId, first.folder, first.chat)).entries || []).length;
  },
  tasks: async (chat) => ((await chatsApi.routinesIn(String(chat.id))).routines || []).length,
  // What its bots pinned here, as the notice board's card lists it (MercbotPinnedCard.vue).
  pinned: async (chat) => ((await chatsApi.pinned(String(chat.id))).items || []).length
});
const counts = ref({});
const asked = new Set();
async function readCount(what) {
  if (asked.has(what)) return;
  asked.add(what);
  const chat = props.chat;
  try {
    const count = await READ_COUNT[what](chat);
    if (props.chat.id === chat.id) counts.value = { ...counts.value, [what]: count };
  } catch {
    if (props.chat.id === chat.id) asked.delete(what);
  }
}
watch(() => host.open, (key) => {
  const what = COUNTED[String(key || "").split(":")[0]];
  if (what) readCount(what);
});
// Another room drawn here closes the last one's peek, and its things are new: they peek again, and are read again.
watch(() => props.chat.id, () => {
  host.close();
  host.forget();
  counts.value = {};
  asked.clear();
});
const things = computed(() => sceneThings(scene.value));
// What its computer is, as its screen slot says (plan item 12): the screen's and the remote's peek turn it on and off.
const computerPower = ref("");
const place = computed(() => ({ chat: props.chat, title: props.title, scene: scene.value, guideName: props.guide?.name || "Mercbot", counts: counts.value, computer: computerPower.value }));
const rights = computed(() => chatRights(props.chat, { me: props.me, manages: props.manages }));
const invites = computed(() => Boolean(primaryActionOf("plus", place.value, rights.value)));
/** What one of its things does, passed up; a figure's with who it is. */
const act = (event) => emit("act", event.place?.member ? { ...event, member: event.place.member } : event);
/** Where someone standing there is, as their button reads it. */
const at = (member) => ({ ...place.value, member });
const screen = computed(() => things.value.find((thing) => thing.kind === "screen") || null);
// While Mercbot sleeps the room holds still (P17): the others' eyes rest in the middle rather than glancing about.
const figureGaze = computed(() => (props.state === "asleep" ? { x: 0, y: 0 } : undefined));
// The computer, small, in the fixed slot the scene draws it around (plan item 23, MercbotScreenSlot.vue).
const SLOT_BOX = Object.freeze({ left: `${SCREEN_SLOT.x}px`, top: `${SCREEN_SLOT.y}px`, width: `${SCREEN_SLOT.w}px`, height: `${SCREEN_SLOT.h}px` });
// A first look's glints, `{ [kind]: ms its halo starts after }`, together until the last one's halo ends. Where motion is
// reduced they don't pulse: their labels show instead.
const reduced = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const glints = ref({});
let glintTimer = null;
watch(() => props.glint, (glint) => {
  const named = firstLookGlints(Array.isArray(glint) ? glint : [glint]);
  if (!Object.keys(named).length) return;
  glints.value = { ...glints.value, ...named };
  clearTimeout(glintTimer);
  glintTimer = setTimeout(() => { glints.value = {}; }, firstLookLength(named));
}, { immediate: true });
/** Whether a kind of thing pulses now. */
const pulsing = (kind) => !reduced && Object.hasOwn(glints.value, kind);
/** When its pulses start, as a style. */
const glintDelay = (kind) => ({ "--mb-glint-delay": `${glints.value[kind] || 0}ms` });

// Labels, each thing's short name by it: all of them for LABELS_MS after a long press on an empty part of the picture
// (the drawn things and the "+"; the sign and who's there carry their names already), or a still first look's.
const labelsShown = ref(false);
let labelsTimer = null;
function showLabels() {
  labelsShown.value = true;
  clearTimeout(labelsTimer);
  labelsTimer = setTimeout(() => { labelsShown.value = false; }, LABELS_MS);
}
const labelKinds = computed(() => [...things.value.map((thing) => thing.kind), ...(invites.value ? ["plus"] : [])]);
/** The kinds whose labels show now. */
const labelled = computed(() => (labelsShown.value ? labelKinds.value : reduced ? labelKinds.value.filter((kind) => Object.hasOwn(glints.value, kind)) : []));
const shownLabels = computed(() => (labelled.value.length ? thingLabels(things.value, place.value).filter((label) => labelled.value.includes(label.kind)) : []));

// Someone new stepping in while the room is open (plan item 13, arrivals.js: a bot brought in, someone invited joining),
// from where they were noted coming from (`figure:<key>`), else from just below; their own step-in is theirs alone.
const castSpots = new Map();
const castSpot = (key, element) => (element ? castSpots.set(key, element) : castSpots.delete(key));
watchArrivals({
  ids: () => cast.value.shown.map((member) => member.key),
  elementOf: (key) => {
    const element = castSpots.get(key);
    if (element) element.style.animation = "none";
    return element;
  },
  keyOf: (key) => `figure:${key}`,
  scope: () => props.chat.id
});

// Each stands in after the one before it, the `index`th; once the person knows the way in (morph.js roomEntryShort, plan
// item 1), all together.
const stepIn = (index) => `${roomEntryShort() ? 0.45 : 0.45 + index * 0.12}s`;

// In the band the whole picture's sign, things and cast fade out: from the start they're out of reach and unread, so the
// band's own are the only ones there (item 18; a name, a button).
const behindBand = computed(() => (props.band ? { inert: true, "aria-hidden": "true" } : {}));

// A phone's figures stand smaller (roomScenes.js CAST_SPOTS).
const phone = computed(() => props.width < PHONE_WIDTH);
const guideMember = computed(() => cast.value.shown.find((member) => member.guide) || null);

// A file dragged over a bot standing there: it lights up, and dropped, it's offered as the bot's knowledge. Only files
// from outside the page, and only on a bot; anything else is left to the chat's own drop.
const dropping = ref("");
function draggedOver(event, member) {
  if (!member.bot || !carriesFiles(event)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  dropping.value = member.key;
}
function draggedOut(member) {
  if (dropping.value === member.key) dropping.value = "";
}
function droppedOn(event, member) {
  dropping.value = "";
  if (!member.bot || !carriesFiles(event)) return;
  event.preventDefault();
  emit("act", { thing: "figure", action: "knowledge", place: at(member), member, files: [...(event.dataTransfer.files || [])] });
}

// Dragging the world sideways, and a long press showing the labels (useScenePan.js).
const { pan, settling, panStart, panMove, panEnd, quietLongPress, swallowDrag, reveal, concealLater } =
  useScenePan({ band: () => props.band, width: () => props.width, room: () => props.chat.id, showLabels });
// A thing reached by the keyboard off a phone's picture comes into view (item 18: focus lands where the eye can follow).
const focused = (thing, event) => reveal(thing, event);
const blurred = () => concealLater();
const panStyle = computed(() => (pan.value ? { transform: `translateX(${pan.value}px)` } : undefined));
onBeforeUnmount(() => [labelsTimer, glintTimer].forEach(clearTimeout));

// The neon city's towers and their lit windows, the same every time: a plain pattern, no randomness.
const TOWERS = Object.freeze(Array.from({ length: 22 }, (_, index) => ({
  x: index * 56 - 10,
  w: 40 + ((index * 23) % 24),
  h: 70 + ((index * 53) % 110)
})));
const FAR = Object.freeze(Array.from({ length: 30 }, (_, index) => ({ x: index * 42 - 20, w: 36, h: 90 + ((index * 37) % 90) })));
const lit = (which) => TOWERS.flatMap((tower, index) => Array.from({ length: Math.floor(tower.h / 18) }, (_, row) => row)
  .flatMap((row) => [0, 1, 2].filter((column) => (index * 7 + row * 3 + column * 5 + which) % 4 === 0)
    .map((column) => ({ x: tower.x + 6 + column * 11, y: 200 - tower.h + 10 + row * 18, pink: (index + row) % 3 === 0 }))));
const WINDOWS = Object.freeze([lit(0), lit(2)]);
const RAIN = Object.freeze(Array.from({ length: 90 }, (_, index) => ({ x: (index * 137) % 1200, y: (index * 89) % 480 })));
const FLOWERS = Object.freeze(Array.from({ length: 14 }, (_, index) => ({ x: 60 + index * 82 + ((index * 29) % 30), h: 22 + ((index * 13) % 20), alt: index % 2 === 1 })));
const TILES = Object.freeze(Array.from({ length: 4 }, (_, row) => Array.from({ length: 30 }, (_, column) => ({ x: column * 40 + (row % 2) * 20, y: 104 + row * 18 }))).flat());
</script>

<template>
  <div
    :key="chat.id"
    class="mb-scene"
    :class="[`mb-scene--${scene}`, { 'mb-scene--attic': chat.archivedAt, 'mb-scene--band': band }]"
    :style="{ '--mb-scene-pink': c.pink, '--mb-scene-cyan': c.cyan, '--mb-scene-ms': `${MOTION.small}ms`, '--mb-scene-place-ms': `${MOTION.place}ms`, '--mb-scene-ease': EASE }"
    @pointerdown="panStart"
    @pointermove="panMove"
    @pointerup="panEnd"
    @pointercancel="panEnd"
    @contextmenu="quietLongPress"
    @click.capture="swallowDrag"
  >
    <!-- The world and its things, dragged sideways together: the things on a layer of their own, over who stands there. -->
    <div class="mb-scene__pan" :class="{ 'mb-scene__pan--settling': settling }" :style="panStyle">
      <div class="mb-scene__world" aria-hidden="true">
        <!-- The neon city at night: far towers, near towers with lit windows flickering, rain, a flying car. -->
        <template v-if="scene === 'neon'">
          <svg class="mb-scene__still" width="1200" height="240">
            <defs>
              <linearGradient :id="`${uid}-sky`" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" :stop-color="c.skyFrom" /><stop offset="1" :stop-color="c.skyTo" />
              </linearGradient>
            </defs>
            <rect width="1200" height="240" :fill="`url(#${uid}-sky)`" />
            <rect v-for="tower in FAR" :key="`f${tower.x}`" :x="tower.x" :y="200 - tower.h" :width="tower.w" :height="tower.h" :fill="c.towersFar" />
            <rect v-for="tower in TOWERS" :key="`t${tower.x}`" :x="tower.x" :y="200 - tower.h" :width="tower.w" :height="tower.h" :fill="c.towers" />
            <rect y="200" width="1200" height="40" :fill="c.floor" />
            <path v-for="index in 13" :key="`g${index}`" :d="`M${600 + (index - 7) * 40} 200 L${600 + (index - 7) * 160} 240`" :stroke="c.pink" stroke-opacity="0.35" />
            <path d="M0 214 H1200 M0 228 H1200" :stroke="c.cyan" stroke-opacity="0.25" />
          </svg>
          <span v-for="(group, index) in WINDOWS" :key="`w${index}`" class="mb-scene__layer mb-scene__flicker" :style="{ animationDelay: `${index * -1.7}s` }">
            <svg width="1200" height="240">
              <rect v-for="spot in group" :key="`${spot.x}-${spot.y}`" :x="spot.x" :y="spot.y" width="6" height="8" :fill="spot.pink ? c.pink : c.cyan" />
            </svg>
          </span>
          <span class="mb-scene__layer mb-scene__rain">
            <svg width="1200" height="480">
              <path v-for="drop in RAIN" :key="`${drop.x}-${drop.y}`" :d="`M${drop.x} ${drop.y} l-4 14`" :stroke="c.rain" stroke-opacity="0.45" stroke-width="1.5" />
            </svg>
          </span>
          <span class="mb-scene__car">
            <svg width="64" height="18">
              <rect x="4" y="5" width="50" height="9" rx="4.5" :fill="c.car" />
              <rect x="16" y="1" width="22" height="7" rx="3.5" :fill="c.car" />
              <rect x="50" y="8" width="10" height="3" rx="1.5" :fill="c.cyan" />
              <rect x="0" y="8" width="6" height="3" rx="1.5" :fill="c.pink" />
            </svg>
          </span>
        </template>

        <!-- The kitchen: tiles, a window with the sun, a counter with a pot steaming, a plant. -->
        <template v-else-if="scene === 'kitchen'">
          <svg class="mb-scene__still" width="1200" height="240">
            <rect width="1200" height="240" :fill="c.wall" />
            <rect y="100" width="1200" height="76" :fill="c.tiles" />
            <rect v-for="tile in TILES" :key="`${tile.x}-${tile.y}`" :x="tile.x" :y="tile.y" width="40" height="18" fill="none" :stroke="c.tileLine" />
            <rect x="760" y="18" width="170" height="86" rx="6" :fill="c.sky" stroke="white" stroke-width="6" />
            <circle cx="890" cy="48" r="16" :fill="c.sun" />
            <path d="M845 18 V104" stroke="white" stroke-width="5" />
            <rect y="176" width="1200" height="64" :fill="c.counter" />
            <rect y="170" width="1200" height="10" :fill="c.top" />
            <rect x="250" y="142" width="64" height="30" rx="6" :fill="c.pot" />
            <rect x="242" y="138" width="80" height="7" rx="3.5" :fill="c.pot" />
            <rect x="1010" y="146" width="34" height="26" rx="4" :fill="c.counter" />
          </svg>
          <span v-for="index in 3" :key="`s${index}`" class="mb-scene__steam" :style="{ left: `${262 + index * 12}px`, animationDelay: `${index * -0.9}s` }">
            <svg width="16" height="16"><circle cx="8" cy="8" r="7" :fill="c.steam" fill-opacity="0.8" /></svg>
          </span>
          <span class="mb-scene__sway" style="left: 1000px; top: 96px; width: 54px; height: 54px;">
            <svg width="54" height="54">
              <path d="M27 54 C20 36 8 30 4 18 C18 20 26 34 27 54 C28 34 36 16 50 10 C46 26 34 36 27 54" :fill="c.leaf" />
            </svg>
          </span>
        </template>

        <!-- The garden: sky, the sun turning, hills, clouds drifting, flowers in the breeze. -->
        <template v-else-if="scene === 'garden'">
          <svg class="mb-scene__still" width="1200" height="240">
            <defs>
              <linearGradient :id="`${uid}-sky`" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" :stop-color="c.skyFrom" /><stop offset="1" :stop-color="c.skyTo" />
              </linearGradient>
            </defs>
            <rect width="1200" height="240" :fill="`url(#${uid}-sky)`" />
            <ellipse cx="300" cy="230" rx="420" ry="110" :fill="c.hillFar" />
            <ellipse cx="950" cy="236" rx="460" ry="100" :fill="c.hillFar" />
            <rect y="190" width="1200" height="50" :fill="c.grass" />
            <ellipse cx="620" cy="214" rx="680" ry="44" :fill="c.hill" />
          </svg>
          <span class="mb-scene__sun" style="left: 880px; top: 14px;">
            <svg width="72" height="72">
              <path v-for="ray in 8" :key="ray" d="M36 2 V12" :stroke="c.sun" stroke-width="4" stroke-linecap="round" :transform="`rotate(${ray * 45} 36 36)`" />
              <circle cx="36" cy="36" r="18" :fill="c.sun" />
            </svg>
          </span>
          <span v-for="index in 2" :key="`c${index}`" class="mb-scene__drift" :style="{ top: `${12 + index * 34}px`, animationDuration: `${50 + index * 22}s`, animationDelay: `${index * -21}s` }">
            <svg width="110" height="44"><g :fill="c.cloud"><circle cx="30" cy="28" r="14" /><circle cx="54" cy="20" r="18" /><circle cx="80" cy="28" r="13" /><rect x="22" y="28" width="66" height="14" rx="7" /></g></svg>
          </span>
          <span v-for="(group, index) in [false, true]" :key="`fl${index}`" class="mb-scene__layer mb-scene__breeze" :style="{ animationDelay: `${index * -1.6}s` }">
            <svg width="1200" height="240">
              <g v-for="flower in FLOWERS.filter((entry) => entry.alt === group)" :key="flower.x">
                <path :d="`M${flower.x} 206 V${206 - flower.h}`" :stroke="c.stem" stroke-width="3" />
                <circle v-for="petal in 5" :key="petal" :cx="flower.x + 6 * Math.cos(petal * 1.2566)" :cy="206 - flower.h + 6 * Math.sin(petal * 1.2566)" r="5" :fill="flower.alt ? c.petalAlt : c.petal" />
                <circle :cx="flower.x" :cy="206 - flower.h" r="3.5" fill="white" />
              </g>
            </svg>
          </span>
        </template>

        <!-- The living room: striped wallpaper, a window, a sofa, a rug, a lamp glowing. -->
        <template v-else-if="scene === 'home'">
          <svg class="mb-scene__still" width="1200" height="240">
            <rect width="1200" height="240" :fill="c.wall" />
            <rect v-for="index in 30" :key="index" :x="index * 40" width="18" height="190" :fill="c.stripe" />
            <rect x="170" y="30" width="150" height="110" rx="6" :fill="c.window" :stroke="c.frame" stroke-width="7" />
            <path d="M245 30 V140 M170 85 H320" :stroke="c.frame" stroke-width="5" />
            <rect y="190" width="1200" height="50" :fill="c.floor" />
            <ellipse cx="600" cy="214" rx="360" ry="18" :fill="c.rug" fill-opacity="0.7" />
            <rect x="820" y="118" width="250" height="56" rx="18" :fill="c.sofaDark" />
            <rect x="836" y="140" width="218" height="46" rx="12" :fill="c.sofa" />
          </svg>
          <span class="mb-scene__glow" style="left: 1060px; top: 10px;">
            <svg width="120" height="120">
              <defs>
                <radialGradient :id="`${uid}-glow`"><stop offset="0" :stop-color="c.lamp" stop-opacity="0.9" /><stop offset="1" :stop-color="c.lamp" stop-opacity="0" /></radialGradient>
              </defs>
              <circle cx="60" cy="60" r="60" :fill="`url(#${uid}-glow)`" />
            </svg>
          </span>
        </template>

        <!-- A quiet corner: a window, two armchairs on a rug, a plant swaying, and a closed door, Mercbot's shape waiting
           behind its frosted glass. -->
        <template v-else-if="scene === 'quiet'">
          <svg class="mb-scene__still" width="1200" height="240">
            <rect width="1200" height="240" :fill="c.wall" />
            <rect y="184" width="1200" height="12" :fill="c.skirting" />
            <rect y="196" width="1200" height="44" :fill="c.floor" />
            <rect x="150" y="34" width="150" height="104" rx="6" :fill="c.window" :stroke="c.frame" stroke-width="7" />
            <path d="M225 34 V138" :stroke="c.frame" stroke-width="5" />
            <ellipse cx="560" cy="214" rx="300" ry="16" :fill="c.rug" />
            <g v-for="x in [330, 690]" :key="`a${x}`">
              <rect :x="x" y="120" width="120" height="72" rx="22" :fill="c.chairDark" />
              <rect :x="x - 14" y="148" width="30" height="50" rx="12" :fill="c.chair" />
              <rect :x="x + 104" y="148" width="30" height="50" rx="12" :fill="c.chair" />
              <rect :x="x + 10" y="164" width="100" height="30" rx="10" :fill="c.chair" />
              <path :d="`M${x + 4} 198 v10 M${x + 116} 198 v10`" :stroke="c.doorFrame" stroke-width="6" stroke-linecap="round" />
            </g>
            <rect x="884" y="30" width="132" height="168" rx="4" :fill="c.doorFrame" />
            <rect x="894" y="40" width="112" height="158" rx="2" :fill="c.door" />
            <rect x="914" y="56" width="72" height="66" rx="4" :fill="c.glass" />
            <rect x="912" y="136" width="76" height="46" rx="3" fill="none" :stroke="c.doorFrame" stroke-width="3" />
            <circle cx="994" cy="128" r="6" :fill="c.knob" />
            <path d="M1074 198 L1066 160 H1114 L1106 198 Z" :fill="c.pot" />
          </svg>
          <span class="mb-scene__window" style="left: 914px; top: 56px; width: 72px; height: 66px;">
            <span class="mb-scene__waiting">
              <svg width="72" height="66">
                <g :fill="c.waiting"><circle cx="26" cy="40" r="15" /><circle cx="44" cy="32" r="18" /><circle cx="58" cy="44" r="12" /><rect x="16" y="42" width="50" height="24" rx="10" /></g>
              </svg>
            </span>
          </span>
          <svg class="mb-scene__still" width="1200" height="240" style="pointer-events: none;">
            <rect x="914" y="56" width="72" height="66" rx="4" :fill="c.glass" fill-opacity="0.55" :stroke="c.doorFrame" stroke-width="3" />
          </svg>
          <span class="mb-scene__sway" style="left: 1050px; top: 96px; width: 80px; height: 70px;">
            <svg width="80" height="70">
              <path d="M40 70 C30 48 12 40 6 22 C24 26 36 44 40 70 C42 44 54 20 74 12 C68 34 52 46 40 70" :fill="c.leaf" />
              <path d="M40 70 C36 52 30 34 34 8 C44 28 44 50 40 70" :fill="c.leafDark" />
            </svg>
          </span>
        </template>

        <!-- The studio, for anything else: a window with clouds going by, a shelf of books, a desk with a lamp glowing (its
           screen is the computer's, moved up to the screen slot). -->
        <template v-else>
          <svg class="mb-scene__still" width="1200" height="240">
            <rect width="1200" height="240" :fill="c.wall" />
            <rect x="190" y="26" width="220" height="120" rx="8" :fill="c.window" />
            <rect y="196" width="1200" height="44" :fill="c.floor" />
            <rect x="770" y="84" width="230" height="8" :fill="c.shelf" />
            <rect v-for="(book, index) in c.book" :key="index" :x="790 + index * 22" :y="84 - (36 + (index % 2) * 8)" width="16" :height="36 + (index % 2) * 8" :fill="book" />
            <rect x="890" y="150" width="200" height="10" :fill="c.desk" />
            <path d="M904 160 V198 M1076 160 V198" :stroke="c.desk" stroke-width="6" />
          </svg>
          <span class="mb-scene__window" style="left: 190px; top: 26px; width: 220px; height: 120px;">
            <span class="mb-scene__drift mb-scene__drift--near">
              <svg width="90" height="36"><g :fill="c.cloud"><circle cx="24" cy="22" r="11" /><circle cx="44" cy="16" r="14" /><circle cx="64" cy="22" r="10" /><rect x="16" y="22" width="56" height="11" rx="5.5" /></g></svg>
            </span>
          </span>
          <svg class="mb-scene__still" width="1200" height="240" style="pointer-events: none;">
            <rect x="190" y="26" width="220" height="120" rx="8" fill="none" :stroke="c.frame" stroke-width="8" />
            <path d="M300 26 V146" :stroke="c.frame" stroke-width="6" />
          </svg>
          <span class="mb-scene__glow" style="left: 1010px; top: 100px;">
            <svg width="100" height="64"><ellipse cx="60" cy="46" rx="44" ry="14" :fill="c.lampShade" fill-opacity="0.45" /></svg>
          </span>
        </template>
      </div>
    </div>

    <!-- Its things, each a button over its drawing, settling with the place. -->
    <div class="mb-scene__pan mb-scene__pan--things" :class="{ 'mb-scene__pan--settling': settling }" :style="panStyle" v-bind="behindBand">
      <div class="mb-scene__things">
        <MercbotTappable
          v-for="thing in things"
          :key="thing.kind"
          :kind="thing.kind"
          :place="place"
          :rights="rights"
          :glint="pulsing(thing.kind)"
          class="mb-scene__thing"
          :style="{ left: `${thing.x}px`, top: `${thing.y}px`, width: `${thing.w}px`, height: `${thing.h}px`, ...glintDelay(thing.kind) }"
          @act="act"
          @focusin="focused(thing, $event)"
          @focusout="blurred"
        >
          <svg v-if="thing.shapes.length" :width="thing.w" :height="thing.h" aria-hidden="true">
            <component :is="tag" v-for="([tag, attributes], index) in thing.shapes" :key="index" v-bind="attributes" />
          </svg>
        </MercbotTappable>
        <!-- The computer's picture in its slot, paused in the band; a press falls through to it. -->
        <MercbotScreenSlot v-if="screen" :chat-id="String(chat.id)" :paused="band" :glass="c.tvScreen" :style="SLOT_BOX" @power="computerPower = $event" />
        <!-- Their labels, shown together for a moment (a long press, or a still first look). -->
        <span
          v-for="label in shownLabels"
          :key="`label-${label.kind}`"
          class="mb-scene__label"
          :class="{ 'mb-scene__label--above': label.above }"
          :style="{ left: `${label.x}px`, top: `${label.y}px` }"
          aria-hidden="true"
        >{{ label.text }}</span>
      </div>
    </div>

    <!-- Its name, the room's own card: a neon sign in the city, a label anywhere else, beside the computer. -->
    <MercbotTappable kind="sign" :place="place" :rights="rights" :glint="pulsing('sign')" class="mb-scene__sign" :style="glintDelay('sign')" v-bind="behindBand" @act="act">
      <span class="mb-scene__name" :class="{ 'mb-scene__name--neon': scene === 'neon' }">{{ title }}</span>
    </MercbotTappable>

    <!-- Who's in it, stepping in one after another (together once the person knows the way in), Mercbot first, each a button; a star over the leader. -->
    <ul class="mb-scene__cast" aria-label="Who's in this room" v-bind="behindBand">
      <li
        v-for="(member, index) in cast.shown"
        :key="member.key"
        :ref="(element) => castSpot(member.key, element)"
        class="mb-scene__member"
        :class="{ 'mb-scene__member--guide': member.guide, 'mb-scene__member--dropping': dropping === member.key }"
        :data-mercbot-face="member.guide && !band ? '' : undefined"
        :style="{ '--mb-step': stepIn(index), '--mb-bob': `${index * -0.7}s` }"
        @dragover="draggedOver($event, member)"
        @dragleave="draggedOut(member)"
        @drop="droppedOn($event, member)"
      >
        <MercbotInvitedFigure v-if="member.invited" :member="member" class="mb-scene__figure" />
        <MercbotTappable
          v-else
          :kind="member.guide ? 'mercbot' : 'figure'"
          :spot="member.key"
          :place="member.guide ? place : at(member)"
          :rights="rights"
          :glint="pulsing(member.guide ? 'mercbot' : 'figure')"
          class="mb-scene__figure"
          :style="glintDelay(member.guide ? 'mercbot' : 'figure')"
          @act="act"
        >
          <span class="mb-scene__bob">
            <MercbotAvatar v-if="member.bot" :bot="member.bot" :size="member.guide ? (phone ? 64 : 84) : (phone ? 48 : 64)" :state="member.guide ? state : 'idle'" :gaze="member.guide ? undefined : figureGaze" />
            <span v-else class="mb-scene__person" aria-hidden="true">{{ member.initials }}</span>
          </span>
          <span class="mb-scene__tag" aria-hidden="true">{{ member.name }}</span>
        </MercbotTappable>
        <svg v-if="member.leader" class="mb-scene__star" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
          <path d="M10 1.5 12.6 7l6 .6-4.5 4 1.3 5.9L10 14.5l-5.4 3 1.3-5.9-4.5-4 6-.6Z" />
        </svg>
      </li>
      <li v-if="cast.more" class="mb-scene__member mb-scene__member--more" :style="{ '--mb-step': stepIn(cast.shown.length) }">
        <span class="mb-scene__person">+{{ cast.more }}</span>
      </li>
      <!-- An empty spot at the end, for whoever the person invites. -->
      <li v-if="invites" class="mb-scene__member mb-scene__member--plus" :style="{ '--mb-step': stepIn(cast.shown.length + 1) }">
        <MercbotTappable kind="plus" :place="place" :rights="rights" :glint="pulsing('plus')" class="mb-scene__plus" :style="glintDelay('plus')" @act="act">
          <span class="mb-scene__person mb-scene__person--plus" aria-hidden="true">+</span>
        </MercbotTappable>
        <span v-if="labelled.includes('plus')" class="mb-scene__label mb-scene__label--plus" aria-hidden="true">{{ tappableLabel("plus", place) }}</span>
      </li>
    </ul>

    <!-- The band (item 10): the name sign, a small Mercbot, the leader and the computer's screen, in a row. -->
    <div v-if="band" class="mb-scene__band">
      <MercbotTappable kind="sign" spot="band" :place="place" :rights="rights" class="mb-scene__band-sign" @act="act">
        <span class="mb-scene__name" :class="{ 'mb-scene__name--neon': scene === 'neon' }">{{ title }}</span>
      </MercbotTappable>
      <MercbotTappable v-if="guideMember" kind="mercbot" spot="band" :place="place" :rights="rights" data-mercbot-face @act="act">
        <MercbotAvatar :bot="guideMember.bot" :size="40" :state="state" />
      </MercbotTappable>
      <span v-if="cast.leader && !cast.leader.guide" class="mb-scene__band-leader">
        <MercbotTappable kind="figure" :spot="`band-${cast.leader.key}`" :place="at(cast.leader)" :rights="rights" @act="act">
          <MercbotAvatar :bot="cast.leader.bot" :size="40" state="idle" :gaze="figureGaze" />
        </MercbotTappable>
        <svg class="mb-scene__star" width="16" height="16" viewBox="0 0 20 20" aria-hidden="true">
          <path d="M10 1.5 12.6 7l6 .6-4.5 4 1.3 5.9L10 14.5l-5.4 3 1.3-5.9-4.5-4 6-.6Z" />
        </svg>
      </span>
      <MercbotTappable v-if="screen" kind="screen" spot="band" :place="place" :rights="rights" class="mb-scene__band-screen" @act="act">
        <svg width="64" height="44" :viewBox="`0 0 ${screen.w} ${screen.h}`" aria-hidden="true">
          <component :is="tag" v-for="([tag, attributes], index) in screen.shapes" :key="index" v-bind="attributes" />
        </svg>
      </MercbotTappable>
    </div>

    <!-- Going in: two doors slide open. -->
    <span class="mb-scene__door mb-scene__door--left" aria-hidden="true" />
    <span class="mb-scene__door mb-scene__door--right" aria-hidden="true" />
  </div>
</template>

<style scoped>
/* A fixed frame: what sticks out is cut off, and nothing scrolls it (clip makes no box that scrolls, as hidden does). */
.mb-scene {
  position: relative;
  overflow: clip;
  width: 100%;
  max-width: 1200px;
  height: 240px;
  margin: 0 auto;
  border-radius: 28px;
  contain: strict;
  isolation: isolate;
  /* Sideways drags are the world's; up and down still scroll the page. A long press shows the labels, never selects. */
  touch-action: pan-y;
  user-select: none;
  -webkit-touch-callout: none;
}

/* The world and its things, dragged sideways together, and settling back. */
.mb-scene__pan {
  position: absolute;
  inset: 0;
}

.mb-scene__pan--settling {
  transition: transform var(--mb-scene-place-ms) var(--mb-scene-ease);
}

/* Tapping things is the main way to act, so a thing always takes a tap on its own spot: its layer, like the name sign,
   is drawn over who stands there (Mercbot's 2 included), and lets a press anywhere else through to the place. */
.mb-scene__pan--things,
.mb-scene > .mb-scene__sign {
  z-index: 3;
}

.mb-scene__pan--things {
  pointer-events: none;
}

/* In the band, the whole picture's things, cast and sign fade out (hidden, so no one can tap or read them), and the
   band's row fades in. */
.mb-scene__things,
.mb-scene__cast,
.mb-scene > .mb-scene__sign {
  transition: opacity var(--mb-scene-ms) var(--mb-scene-ease), visibility 0s linear 0s;
}

.mb-scene--band .mb-scene__things,
.mb-scene--band .mb-scene__cast,
.mb-scene--band > .mb-scene__sign {
  visibility: hidden;
  opacity: 0;
  transition: opacity var(--mb-scene-ms) var(--mb-scene-ease), visibility 0s linear var(--mb-scene-ms);
}

.mb-scene__band {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  /* Clear of the header's Mercbot cloud at the left and its menu at the right. */
  padding: 0 52px 0 calc(48px + env(safe-area-inset-left));
  animation: mb-scene-band-in var(--mb-scene-ms) var(--mb-scene-ease) both;
}

.mb-scene__band > * {
  flex: none;
}

.mb-scene__band > .mb-scene__band-sign {
  display: flex;
  flex: 0 1 auto;
  align-items: center;
  min-width: 0;
  border-radius: 999px;
}

.mb-scene__band-sign .mb-scene__name--neon {
  font-size: 16px;
  letter-spacing: 0.04em;
}

.mb-scene__band-leader {
  position: relative;
}

.mb-scene__band-leader > .mb-scene__star {
  top: -2px;
  right: -4px;
  left: auto;
  margin: 0;
}

.mb-scene__band-screen svg {
  display: block;
}

@keyframes mb-scene-band-in {
  from { opacity: 0; }
  to { opacity: 1; }
}

/* The place: a 1200 by 240 world, centred; it settles as the doors open. */
.mb-scene__world {
  position: absolute;
  top: 0;
  left: 50%;
  width: 1200px;
  height: 240px;
  margin-left: -600px;
  animation: mb-scene-settle 0.9s cubic-bezier(0.2, 0.8, 0.2, 1) both;
  will-change: transform;
}

.mb-scene__still,
.mb-scene__layer {
  position: absolute;
  top: 0;
  left: 0;
  display: block;
}

.mb-scene__layer,
.mb-scene__car,
.mb-scene__steam,
.mb-scene__sway,
.mb-scene__sun,
.mb-scene__drift,
.mb-scene__glow,
.mb-scene__member,
.mb-scene__bob,
.mb-scene__door,
.mb-scene__name {
  will-change: transform, opacity;
}

.mb-scene__car,
.mb-scene__steam,
.mb-scene__sway,
.mb-scene__sun,
.mb-scene__drift,
.mb-scene__glow {
  position: absolute;
  display: block;
  line-height: 0;
}

.mb-scene__flicker {
  animation: mb-scene-flicker 3.4s steps(1, end) infinite;
}

.mb-scene__rain {
  top: -240px;
  animation: mb-scene-rain 0.9s linear infinite;
}

.mb-scene__car {
  top: 54px;
  left: 0;
  animation: mb-scene-fly 11s linear infinite;
}

.mb-scene__steam {
  top: 112px;
  opacity: 0;
  animation: mb-scene-steam 2.7s ease-out infinite;
}

.mb-scene__sway {
  transform-origin: 50% 100%;
  animation: mb-scene-sway 4.6s ease-in-out infinite;
}

.mb-scene__sun {
  animation: mb-scene-turn 30s linear infinite;
}

.mb-scene__drift {
  left: 0;
  animation: mb-scene-drift 60s linear infinite;
}

.mb-scene__window {
  position: absolute;
  overflow: hidden;
  border-radius: 8px;
}

.mb-scene__drift--near {
  top: 30px;
  animation-name: mb-scene-drift-near;
  animation-duration: 26s;
}

.mb-scene__breeze {
  transform-origin: 50% 100%;
  animation: mb-scene-breeze 3.8s ease-in-out infinite;
}

.mb-scene__glow {
  animation: mb-scene-glow 4.2s ease-in-out infinite;
}

/* Mercbot behind the quiet corner's door: he shifts from foot to foot now and then, waiting. */
.mb-scene__waiting {
  position: absolute;
  display: block;
  line-height: 0;
  will-change: transform;
  animation: mb-scene-wait 7s ease-in-out infinite;
}

/* A room in the attic: the place in sepia (its still drawing alone, filtered once, never per frame). */
.mb-scene--attic .mb-scene__still,
.mb-scene--attic .mb-scene__things svg {
  filter: sepia(0.8) saturate(0.85);
}

/* Its things: a layer over the place, laid out as the world is and settling with it, each thing a button at its spot. */
.mb-scene__things {
  position: absolute;
  top: 0;
  left: 50%;
  width: 1200px;
  height: 240px;
  margin-left: -600px;
  pointer-events: none;
  animation: mb-scene-settle 0.9s cubic-bezier(0.2, 0.8, 0.2, 1) both;
}

.mb-scene__things > .mb-scene__thing {
  position: absolute;
  pointer-events: auto;
}

.mb-scene__thing svg {
  display: block;
  overflow: visible;
}

/* A first look's halos start one after another (MercbotTappable.vue's glint, delayed). */
.mb-scene :deep(.mb-tappable--glint)::after {
  animation-delay: var(--mb-glint-delay, 0ms);
}

/* A thing's label: a small pill under it (or over it), fading in, never in the way of a tap. */
.mb-scene__label {
  position: absolute;
  z-index: 1;
  padding: 1px 10px;
  border-radius: 999px;
  background: rgba(var(--v-theme-surface), 0.92);
  color: rgb(var(--v-theme-on-surface));
  font-size: 12px;
  font-weight: 600;
  line-height: 18px;
  white-space: nowrap;
  pointer-events: none;
  transform: translateX(-50%);
  animation: mb-scene-label-in var(--mb-scene-ms) var(--mb-scene-ease) both;
}

.mb-scene__label--above {
  transform: translate(-50%, -100%);
}

.mb-scene__label--plus {
  bottom: calc(100% + 4px);
  left: 50%;
}

@keyframes mb-scene-label-in {
  from { opacity: 0; }
  to { opacity: 1; }
}

/* Its name, the room's own card: at the top, beside the computer's screen slot (which keeps the top centre), clear of
   the header's Mercbot cloud at the top-left. */
.mb-scene > .mb-scene__sign {
  position: absolute;
  top: 7px;
  right: calc(50% + 90px);
  display: flex;
  align-items: center;
  justify-content: flex-end;
  max-width: calc(50% - 150px);
  min-height: 44px;
  border-radius: 999px;
}

.mb-scene__name {
  display: block;
  max-width: 100%;
  overflow: hidden;
  padding: 4px 14px;
  border-radius: 999px;
  background: rgba(var(--v-theme-surface), 0.85);
  color: rgb(var(--v-theme-on-surface));
  font-size: 15px;
  font-weight: 600;
  line-height: 22px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-scene__name--neon {
  background: none;
  color: var(--mb-scene-pink);
  font-size: 22px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  text-shadow: 0 0 6px var(--mb-scene-pink), 0 0 18px var(--mb-scene-pink);
  animation: mb-scene-neon 5s steps(1, end) infinite;
}

/* Who's in it. */
.mb-scene__cast {
  position: absolute;
  right: 0;
  bottom: 6px;
  left: 0;
  display: flex;
  justify-content: center;
  align-items: flex-end;
  gap: 18px;
  margin: 0;
  padding: 0 16px;
  list-style: none;
  pointer-events: none;
}

.mb-scene__member {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  pointer-events: auto;
  animation: mb-scene-step-in 0.6s cubic-bezier(0.3, 1.4, 0.5, 1) var(--mb-step) both;
}

/* Each one a button: their face and name tag. */
.mb-scene__member > .mb-scene__figure {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  border-radius: 16px;
}

/* A file dragged over a bot: it waits to take it. */
.mb-scene__member--dropping > .mb-scene__figure {
  outline: 3px dashed rgb(var(--v-theme-primary));
  outline-offset: 4px;
}

/* The leader's star, over its head. */
.mb-scene__star {
  position: absolute;
  top: -8px;
  left: 50%;
  margin-left: -10px;
  fill: rgb(var(--v-theme-tertiary));
  stroke: rgb(var(--v-theme-surface));
  stroke-width: 1.5;
  pointer-events: none;
}

.mb-scene__bob {
  display: block;
  line-height: 0;
  animation: mb-scene-bob 3.2s ease-in-out var(--mb-bob) infinite;
}

.mb-scene__person {
  display: grid;
  place-items: center;
  width: 56px;
  height: 56px;
  border: 3px solid rgb(var(--v-theme-surface));
  border-radius: 50%;
  background: rgb(var(--v-theme-primary-container));
  color: rgb(var(--v-theme-on-primary-container));
  font-size: 18px;
  font-weight: 600;
  line-height: 1;
}

.mb-scene__tag {
  padding: 1px 10px;
  border-radius: 999px;
  background: rgba(var(--v-theme-surface), 0.9);
  color: rgb(var(--v-theme-on-surface));
  font-size: 12px;
  font-weight: 600;
  line-height: 18px;
  white-space: nowrap;
}

/* The empty spot for whoever's invited next: a dashed circle with a "+", level with the faces. */
.mb-scene__member--plus {
  margin-bottom: 22px;
}

.mb-scene__plus {
  border-radius: 50%;
}

.mb-scene__person--plus {
  border: 3px dashed rgb(var(--v-theme-outline));
  background: rgba(var(--v-theme-surface), 0.7);
  color: rgb(var(--v-theme-on-surface));
  font-size: 28px;
  font-weight: 400;
}

/* Mercbot doesn't step in with the others: it flies in from where it was (mercbotFlight.js), over the doors, walking
   the person in. */
.mb-scene__member--guide {
  position: relative;
  z-index: 2;
  animation: none;
}

/* The doors, sliding open once, by transform alone, so the compositor plays them: a hidden visibility at their end made
   the browser play the whole slide on the page's own thread, restyling and repainting them every frame of Mercbot's
   flight in (a long frame on a slow phone, plan item 14). Slid out, the scene's own edge hides them. */
.mb-scene__door {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 50%;
  background: rgb(var(--v-theme-surface-container-highest));
  animation: mb-scene-door-left 0.8s cubic-bezier(0.6, 0, 0.3, 1) 0.1s both;
}

.mb-scene__door--left {
  left: 0;
  box-shadow: inset -3px 0 0 rgb(var(--v-theme-outline-variant));
}

.mb-scene__door--right {
  right: 0;
  box-shadow: inset 3px 0 0 rgb(var(--v-theme-outline-variant));
  animation-name: mb-scene-door-right;
}

@keyframes mb-scene-settle {
  from { transform: scale(1.08); opacity: 0.4; }
  to { transform: scale(1); opacity: 1; }
}

@keyframes mb-scene-door-left {
  from { transform: translateX(0); }
  to { transform: translateX(-101%); }
}

@keyframes mb-scene-door-right {
  from { transform: translateX(0); }
  to { transform: translateX(101%); }
}

@keyframes mb-scene-step-in {
  from { transform: translateY(40px) scale(0.85); opacity: 0; }
  to { transform: translateY(0) scale(1); opacity: 1; }
}

@keyframes mb-scene-bob {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-5px); }
}

@keyframes mb-scene-flicker {
  0% { opacity: 1; }
  37% { opacity: 0.35; }
  41% { opacity: 1; }
  72% { opacity: 0.6; }
  76% { opacity: 1; }
}

@keyframes mb-scene-neon {
  0% { opacity: 1; }
  61% { opacity: 0.4; }
  63% { opacity: 1; }
  66% { opacity: 0.5; }
  68% { opacity: 1; }
}

@keyframes mb-scene-rain {
  from { transform: translateY(0); }
  to { transform: translateY(240px); }
}

@keyframes mb-scene-fly {
  from { transform: translateX(-80px); }
  to { transform: translateX(1280px); }
}

@keyframes mb-scene-steam {
  0% { transform: translateY(0) scale(0.6); opacity: 0; }
  25% { opacity: 0.8; }
  100% { transform: translateY(-46px) scale(1.5); opacity: 0; }
}

@keyframes mb-scene-sway {
  0%, 100% { transform: rotate(-4deg); }
  50% { transform: rotate(4deg); }
}

@keyframes mb-scene-turn {
  to { transform: rotate(360deg); }
}

@keyframes mb-scene-drift {
  from { transform: translateX(-120px); }
  to { transform: translateX(1220px); }
}

@keyframes mb-scene-drift-near {
  from { transform: translateX(-100px); }
  to { transform: translateX(230px); }
}

@keyframes mb-scene-breeze {
  0%, 100% { transform: skewX(-2deg); }
  50% { transform: skewX(2deg); }
}

@keyframes mb-scene-wait {
  0%, 40%, 100% { transform: translateX(0); }
  50%, 80% { transform: translateX(-10px); }
}

@keyframes mb-scene-glow {
  0%, 100% { opacity: 0.55; }
  50% { opacity: 1; }
}

@media (max-width: 599px) {
  .mb-scene {
    height: 220px;
    border-radius: 20px;
  }

  /* At most four stand, closer and smaller, so the "+n" and the "+" stay in view (roomScenes.js CAST_SPOTS). */
  .mb-scene__cast {
    gap: 6px;
    padding: 0 8px;
  }

  .mb-scene__member {
    width: 56px;
  }

  .mb-scene__member--guide {
    width: 64px;
  }

  .mb-scene__member--more,
  .mb-scene__member--plus {
    width: 48px;
  }

  .mb-scene__person {
    width: 48px;
    height: 48px;
    font-size: 16px;
  }

  .mb-scene__tag {
    max-width: 56px;
    overflow: hidden;
    padding: 1px 6px;
    font-size: 11px;
    text-overflow: ellipsis;
  }

  /* The name sign under the header's Mercbot cloud, left of the computer, on two lines at most. */
  .mb-scene > .mb-scene__sign {
    top: 50px;
    right: auto;
    left: 4px;
    justify-content: flex-start;
    max-width: calc(50% - 88px);
  }

  .mb-scene > .mb-scene__sign .mb-scene__name {
    display: -webkit-box;
    padding: 3px 10px;
    border-radius: 12px;
    font-size: 13px;
    line-height: 17px;
    white-space: normal;
    overflow-wrap: anywhere;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
  }

  .mb-scene__name--neon {
    font-size: 16px;
    letter-spacing: 0.04em;
  }
}

@media (prefers-reduced-motion: reduce) {
  .mb-scene *,
  .mb-scene__world {
    animation: none !important;
  }

  .mb-scene__door {
    display: none;
  }

  .mb-scene__pan--settling,
  .mb-scene__things,
  .mb-scene__cast,
  .mb-scene > .mb-scene__sign {
    transition: none !important;
  }
}
</style>
