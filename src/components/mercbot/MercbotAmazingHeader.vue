<script setup>
import { computed, inject, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef, watch } from "vue";
import { BRAND_ORANGE, ROOM_SCENES } from "@/theme/palettes.js";
import MercbotAvatar from "./MercbotAvatar.vue";
import { CHAT_CARD_HOST_KEY, NO_CHAT_CARD_HOST } from "./chatCardHost.js";
import { BACK_AFTER_AWAY_KEY } from "./useWhileAway.js";
import MercbotMenu from "./MercbotMenu.vue";
import MercbotAmazingMenu from "./MercbotAmazingMenu.vue";
import MercbotRoomScene from "./MercbotRoomScene.vue";
import MercbotScreenSlot from "./MercbotScreenSlot.vue";
import MercbotTappable from "./MercbotTappable.vue";
import MercbotTinyCloud from "./MercbotTinyCloud.vue";
import { TAP_HINT_LINE, tapHintDue } from "./amazingMenu.js";
import { shellPreferences } from "./shellPreferences.js";
import { TAPPABLE_HOST, headerPeekHost } from "./tappables.js";
import { pageMatchesMedia } from "@/browser.js";
import { flyMercbot, rememberMercbot } from "./mercbotFlight.js";
import { LAYER_STACK_KEY, NO_LAYERS, holdFlight } from "./layerStack.js";
import { roomBanded, sceneOfChat } from "./roomScenes.js";
import { FIRST_LOOK_LINE, firstLookKinds, firstLookSchedule } from "./firstLookHints.js";
import MercbotDoorRow from "./MercbotDoorRow.vue";
import MercbotDeskComputer from "./MercbotDeskComputer.vue";
import MercbotStartRoomDoor from "./MercbotStartRoomDoor.vue";
import MercbotSceneThumb from "./MercbotSceneThumb.vue";
import { DOORS_KEY, NO_DOORS, RETURN_DOOR_MS, returnDoorAfter } from "./doorRow.js";
import MercbotRoomCall from "./MercbotRoomCall.vue";
import { morphFrom, noteRoomEntry, takeRect } from "./morph.js";
import { useHeaderResize } from "./useHeaderResize.js";
import { CALLS_KEY } from "./roomCalls.js";
import { sceneSummary } from "./sceneWords.js";
import { NO_CALLS } from "./useRoomCalls.js";

// Amazing mode's top (D-322): the home's main bot, Mercbot, big and in the middle above the chat, always its own orange
// cloud (with the Builder's hat when it's the Builder, as MercbotAvatar draws it), whatever its name; the chat is the
// conversation with it below; in a room, the room drawn as its place, with everyone in it. One menu, beside it, holds what there is to do where the person is (Classic among it).
//
// It's alive (the owner, 21 Dec 2026: "way too static"), cheaply: every motion is a transform of a layer of its own,
// which the browser's compositor moves without drawing anything again. It floats and sways (one CSS animation), leans a
// little toward the pointer (one style write a frame at most, only while the pointer moves: nothing runs at rest), hops
// as it starts thinking and bounces when it's done (a one-off animation), and looks at the person while they type; its
// eyes follow the pointer, and change expression now and then. A hidden tab pauses it (mb-motion-paused), and reduced motion keeps it still.
// Left alone it falls asleep (P17, D-331), and wakes with a stretch.
const props = defineProps({
  // The home's main bot, null while the home's bots load.
  bot: { type: Object, default: null },
  // What it's doing: "thinking" or "working" while it answers, else "idle".
  state: { type: String, default: "idle" },
  // The one menu where the person is, { tiles, more } (the shell's amazingMenu, amazingMenu.js), each tile drawn by
  // MercbotMenuArt as its id says; `act` says which was picked. `menuOpen` (v-model) whether it shows: tapping Mercbot
  // opens it (his `act`, "menu", which the shell's dispatcher runs), as its ☰ does.
  menu: { type: Object, default: () => ({ tiles: [], more: [] }) },
  menuOpen: { type: Boolean, default: false },
  // Mercbot's pocket in the same menu (useAmazingShell.js `pocket`, plan item 16), with the home's name shown under his.
  pocket: { type: Object, default: null },
  // Whether the person is one of the home's owners or admins, who manage every room (the room's things' rights).
  manages: { type: Boolean, default: false },
  // The room open, drawn as its place with who's in it (MercbotRoomScene), or null in the person's own chat with Mercbot.
  room: { type: Object, default: null },
  roomTitle: { type: String, default: "" },
  me: { type: String, default: "" },
  // A den (a chat with another of the home's bots): the header shows that bot as it is, its own colour and shape,
  // instead of Mercbot's orange cloud.
  den: { type: Boolean, default: false },
  // When the bot last wrote something new on screen (an ISO time or ms), or null: he never falls asleep within 30
  // seconds of it, and wakes as it appears.
  lastBotMessageAt: { type: [String, Number], default: null },
  // The ids of the room's bots at work now: their figures offer Stop (MercbotRoomScene).
  working: { type: Array, default: () => [] },
  // The open chat with a bot, by its id ("" elsewhere): the person's own chat with Mercbot, or a den (plan item 25: every
  // chat with a bot keeps its computer, D-197). Its computer shows in the small monitor beside the bot (plan item 23).
  ownChat: { type: String, default: "" },
  // Whether the open chat's messages are here (read, or kept from an earlier visit): a room's way in waits for them.
  chatRead: { type: Boolean, default: true }
});
const emit = defineEmits(["act", "update:menuOpen"]);

// Entering a room on a slow phone (plan item 14): the chat changes at once, and the header takes the new room a frame
// later, so the chat's change and the room's picture (Mercbot's place measured, his own view gone, the room drawn, his
// flight starting) are two frames, not one long one; his own chat's monitor goes with his view. The way in is doors
// first, so the chat's messages land behind them: the room is taken once they're here and drawn (`chatRead`, at once
// for a chat already read), or after READ_WAIT_MS, whichever comes first, so a slow network never holds the doors shut.
// The same room's news shows at once, and so does all of it in a hidden tab, which draws no frames.
const READ_WAIT_MS = 250;
const shownRoom = shallowRef(props.room);
const shownOwnChat = ref(props.ownChat);
let roomFrame = 0;
const sameRoom = (one, other) => (one ? String(one.id) : "") === (other ? String(other.id) : "");
function showRoom() {
  roomFrame = 0;
  shownRoom.value = props.room;
  shownOwnChat.value = props.ownChat;
}
/** Settles once the open chat's messages are here, or after `ms`, whichever comes first. */
function chatReadWithin(ms) {
  if (props.chatRead) return Promise.resolve();
  return new Promise((done) => {
    const ready = () => {
      clearTimeout(timer);
      stop();
      done();
    };
    const timer = setTimeout(ready, ms);
    const stop = watch(() => props.chatRead, (read) => read && ready());
  });
}
let entering = 0;
watch(() => [props.room, props.ownChat], async ([room]) => {
  entering += 1;
  const entry = entering;
  if (roomFrame) cancelAnimationFrame(roomFrame);
  roomFrame = 0;
  if (sameRoom(room, shownRoom.value) || document.hidden) {
    showRoom();
    return;
  }
  // Mercbot is about to leave his place: noted now, as the chat changes, so what waits for the moves this change starts
  // (morph.js changeLanded: a new bot's accent, which rebuilds the whole theme) waits for his flight, not only from the
  // frame it starts in; noted again as he leaves (below), where he really is then.
  rememberMercbot(mercbotFace());
  await chatReadWithin(READ_WAIT_MS);
  if (entry !== entering) return;
  // The frame after the one that draws the chat's change (and its messages): a first frame's callback runs in that
  // same frame.
  roomFrame = requestAnimationFrame(() => {
    roomFrame = requestAnimationFrame(showRoom);
  });
});
onBeforeUnmount(() => {
  entering += 1;
  if (roomFrame) cancelAnimationFrame(roomFrame);
});

// The small monitor beside Mercbot in his own chat (plan item 23; design 3.2), and beside a bot in its den (plan item 25):
// the chat's computer, small, as a room's screen slot shows a room's, the same spot every time, shrinking with the header
// to its band. It's the computer's switch (plan item 12): its peek turns it on, makes it big (the live view growing from
// the monitor's screen onto the stage and shrinking back into it as it's put away, useAmazingStage.js) and turns it off,
// by what its screen says it is (`monitorPower`).
const MONITOR_COLOURS = Object.freeze({ frame: ROOM_SCENES.studio.tv, glass: ROOM_SCENES.studio.tvScreen, glint: ROOM_SCENES.studio.tvGlint });
const monitorPower = ref("");
const monitorPlace = computed(() => ({ chat: { id: shownOwnChat.value }, guideName: props.bot?.name || "Mercbot", computer: monitorPower.value }));

// Tapping Mercbot opens the one menu (plan item 6): his face is a thing like any other (tappables.js "mercbot",
// MercbotTappable.vue's one look), but his menu is his peek, grown into its tiles, so his first tap opens it. The menu
// hangs from him when he opened it, from its ☰ otherwise. On his first three appearances on a device he says "tap me".
// The header's doors act at their first tap too; the monitor beside him peeks first (tappables.js headerPeekHost).
provide(TAPPABLE_HOST, headerPeekHost());
const opener = ref(null);
const menuShown = computed({
  get: () => props.menuOpen,
  set: (open) => {
    if (!open) opener.value = null;
    emit("update:menuOpen", open);
  }
});
/** Mercbot tapped: the menu opens from him (the shell's dispatcher runs his "menu"). */
function tappedMercbot(picked) {
  opener.value = header.value?.querySelector(".mb-amazing__face") || null;
  hint.value = "";
  emit("act", picked);
}
/** A tile picked: the menu closes and its action goes to the shell's dispatcher. */
function picked(id) {
  menuShown.value = false;
  emit("act", id);
}
const HINT_MS = 8000;
const hint = ref("");
let hintTimer = null;
// Counted once a page, the first time his face shows in his own chat.
let hintCounted = false;
function hintOnce() {
  if (hintCounted || shownRoom.value || props.den || !props.bot) return;
  hintCounted = true;
  const seen = Number(shellPreferences.mercbotTapHints) || 0;
  if (!tapHintDue(seen)) return;
  shellPreferences.mercbotTapHints = seen + 1;
  hint.value = TAP_HINT_LINE;
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => { hint.value = ""; }, HINT_MS);
}
watch(() => [props.bot, shownRoom.value, props.den], hintOnce);
onMounted(hintOnce);
onBeforeUnmount(() => clearTimeout(hintTimer));

// A device's first room (plan item 29, firstLookHints.js): its things glint one after another, with Mercbot's line,
// once per device. Leaving the room mid-way ends it: no glint goes on in the next place, and his line goes with it.
const glint = ref("");
const glintTimers = [];
function firstLook() {
  if (glintTimers.length) {
    glintTimers.splice(0).forEach(clearTimeout);
    glint.value = "";
    if (hint.value === FIRST_LOOK_LINE) hint.value = "";
  }
  if (!shownRoom.value || shellPreferences.firstLookSeen) return;
  shellPreferences.firstLookSeen = true;
  const steps = firstLookSchedule(firstLookKinds(sceneOfChat(shownRoom.value, props.roomTitle)));
  hint.value = FIRST_LOOK_LINE;
  glint.value = steps[0].kind;
  for (const { kind, at } of steps.slice(1)) {
    glintTimers.push(setTimeout(() => {
      glint.value = kind;
      if (!kind) hint.value = "";
    }, at));
  }
}
watch(() => shownRoom.value?.id, firstLook);
onMounted(firstLook);
onBeforeUnmount(() => glintTimers.forEach(clearTimeout));
const face = computed(() => {
  if (!props.bot) return null;
  return props.den ? props.bot : { ...props.bot, shape: "mercbot", color: BRAND_ORANGE };
});
// The cloud's drawing, at its big size: the band scales it down (to 88px).
const CLOUD = 240;

// Its expression (manga eyes that never blink, D-44): looking at the person while they type, wondering while it thinks,
// glancing about while it works, happy for a moment once it's done, else following the pointer with its eyes.
const typing = ref(false);
const pleased = ref(false);
let pleasedTimer = null;
const shown = computed(() => {
  if (props.state !== "idle") return props.state;
  if (pleased.value) return "happy";
  return typing.value ? "settled" : "idle";
});

// Its lids (the owner, 21 Dec 2026: "half blinks and eye expression changes are fine"): never a full blink, but while
// it's idle, every few seconds a little change of expression: a sleepy half-blink, a sly narrow look held a moment, or a
// happy one. One timer, a class or two changed each time: the lids slide on the compositor.
const lid = ref("open");
let moodTimer = null;
let lidTimer = null;
function moodLater() {
  clearTimeout(moodTimer);
  moodTimer = setTimeout(changeMood, 3500 + Math.random() * 4500);
}
function changeMood() {
  if (shown.value === "idle" && !asleep.value && !document.hidden) {
    const pick = Math.random();
    if (pick < 0.5) holdLid("half", 220);
    else if (pick < 0.72) holdLid("narrow", 1400);
    else if (pick < 0.86) beHappy(1300);
  }
  moodLater();
}
function holdLid(to, ms) {
  lid.value = to;
  clearTimeout(lidTimer);
  lidTimer = setTimeout(() => { lid.value = "open"; }, ms);
}
function beHappy(ms) {
  pleased.value = true;
  clearTimeout(pleasedTimer);
  pleasedTimer = setTimeout(() => { pleased.value = false; }, ms);
}

// A hop as it starts thinking, a bounce when it's done: one-off, replayed by its key.
const move = ref("");
const moveKey = ref(0);
watch(() => props.state, (now, before) => {
  if (now === before) return;
  restAgain(now);
  move.value = now === "idle" ? "bounce" : before === "idle" ? "hop" : "";
  moveKey.value += 1;
  if (now === "idle") beHappy(2500);
});

// Leaning toward the pointer: at most one write a frame, and none while the pointer is still. Its eyes follow it too, a
// new gaze at most every 120 ms and only when it moves enough to show; two seconds after the pointer stops they glance
// about again.
const lean = ref(null);
const gaze = ref(null);
let frame = 0;
let pointer = null;
let gazedAt = 0;
let gazeTimer = null;
function follow(event) {
  pointer = { x: event.clientX, y: event.clientY };
  if (!frame) frame = requestAnimationFrame(applyLean);
}
function applyLean() {
  frame = 0;
  const box = lean.value?.getBoundingClientRect();
  if (!box || !pointer) return;
  const dx = Math.max(-1, Math.min(1, (pointer.x - (box.left + box.width / 2)) / 600));
  const dy = Math.max(-1, Math.min(1, (pointer.y - (box.top + box.height / 2)) / 600));
  lean.value.style.transform = `translate(${(dx * 10).toFixed(1)}px, ${(dy * 6).toFixed(1)}px) rotate(${(dx * 6).toFixed(1)}deg)`;
  const to = { x: Math.round(dx * 3.5 * 2) / 2, y: Math.round(dy * 3.5 * 2) / 2 };
  const now = Date.now();
  if (now - gazedAt >= 120 && (!gaze.value || gaze.value.x !== to.x || gaze.value.y !== to.y)) {
    gazedAt = now;
    gaze.value = to;
  }
  clearTimeout(gazeTimer);
  gazeTimer = setTimeout(() => { gaze.value = null; }, 2000);
}
// Mercbot moves to where it ends up (mercbotFlight.js): as a room opens or closes, or another room opens, its face is
// noted where it was before the change and flies to where it is after it, the cloud above the chat or its place in the
// room; as the header first shows it (a new home, from the first home's big Mercbot), it flies in from there.
const header = ref(null);
const mercbotFace = () => (header.value ? header.value.querySelector("[data-mercbot-face]") : null);
const roomId = () => (shownRoom.value ? String(shownRoom.value.id) : "");
watch(roomId, () => rememberMercbot(mercbotFace()), { flush: "pre" });
/** @type {typeof NO_LAYERS} Each flight is a layer while it plays (layerStack.js): Back or Escape reverses it. */
const layers = inject(LAYER_STACK_KEY, NO_LAYERS);
// Room entry gets shorter once the person knows the way (plan item 1, morph.js): each move into a room is counted on the
// device, and from the fourth his flight in takes the short timing (the room's cast then appears together).
let countedRoom = "";
function flyHere() {
  const here = roomId();
  const into = Boolean(here) && here !== countedRoom;
  countedRoom = here;
  holdFlight(layers, flyMercbot(mercbotFace(), { kind: into ? noteRoomEntry().kind : "place" }));
}
watch([roomId, () => Boolean(face.value)], () => nextTick(flyHere), { flush: "post" });

// Asleep (P17; the owner, 21 Dec 2026; D-331 amends D-44 for this alone): 30 seconds with no input (pointer, key, touch,
// scroll, focus) and it falls asleep, its eyes closed, breathing slowly, a little dimmed, a "z" rising for two minutes,
// and the room's own motion paused. Never while it answers, and never within 30 seconds of something new it wrote. The
// next input, or a call (`wake`, exposed for the shell), wakes it with a stretch. One timeout: an input only notes its
// time, and the timeout, when it fires, sleeps or waits for what is left of the 30 seconds.
const SLEEPS_AFTER_MS = 30000;
// Its eyes while asleep, the irises held in the middle under the closed lids so no glance plays.
const RESTING_GAZE = Object.freeze({ x: 0, y: 0 });
/** @type {boolean} Back after time away (While you were away, useWhileAway.js): found asleep as the page opens (J15). */
const backAfterAway = inject(BACK_AFTER_AWAY_KEY, false);
const asleep = ref(backAfterAway);
const eyes = computed(() => (asleep.value ? "closed" : lid.value));
let quiet = false;
let stirredAt = Date.now();
const openedAt = stirredAt;
let sleepTimer = null;
function writtenAt() {
  const at = typeof props.lastBotMessageAt === "string" ? Date.parse(props.lastBotMessageAt) : props.lastBotMessageAt;
  return Number.isFinite(at) ? at : 0;
}
function sleepIn(ms) {
  clearTimeout(sleepTimer);
  sleepTimer = setTimeout(doze, ms);
}
function doze() {
  sleepTimer = null;
  if (props.state !== "idle") return;
  const still = Date.now() - Math.max(stirredAt, writtenAt());
  if (still < SLEEPS_AFTER_MS) {
    sleepIn(SLEEPS_AFTER_MS - still);
    return;
  }
  asleep.value = true;
  clearTimeout(moodTimer);
  clearTimeout(lidTimer);
  clearTimeout(pleasedTimer);
  lid.value = "open";
  pleased.value = false;
}
/** Wakes it with a stretch if it sleeps (a call does, as any input), and starts the 30 seconds again. */
function wake() {
  stirredAt = Date.now();
  if (props.state === "idle") sleepIn(SLEEPS_AFTER_MS);
  if (!asleep.value) return;
  asleep.value = false;
  move.value = "stretch";
  moveKey.value += 1;
  if (!quiet) moodLater();
}
/** An input: its time noted, and a sleeping Mercbot woken. */
function stirred() {
  if (asleep.value) {
    wake();
    return;
  }
  stirredAt = Date.now();
  if (!sleepTimer && props.state === "idle") sleepIn(SLEEPS_AFTER_MS);
}
/** It answers (awake, no timeout) or has just answered (the 30 seconds from now). */
function restAgain(state) {
  clearTimeout(sleepTimer);
  sleepTimer = null;
  asleep.value = false;
  stirredAt = Date.now();
  if (state === "idle") sleepIn(SLEEPS_AFTER_MS);
}
watch(() => props.lastBotMessageAt, (at) => {
  // Something new he wrote wakes him; a message from before the page opened (his last one, read as it loads) doesn't.
  if (at != null && asleep.value && writtenAt() > openedAt) wake();
});
defineExpose({ wake });

function pointed(event) {
  stirred();
  if (!quiet) follow(event);
}
function typed(event) {
  // Focus only the page moves (a card's title taking the keyboard as it opens, a landing: tabindex -1) is no input.
  if (!(event.target instanceof Element && event.target.closest('[tabindex="-1"]') === event.target)) stirred();
  if (event.target instanceof Element && event.target.closest("textarea, [contenteditable='true'], input")) typing.value = event.type === "focusin";
  if (event.target instanceof Element && event.target.closest(".mb-composer__input")) composing.value = event.type === "focusin";
  if (event.type === "focusin" && typing.value) used();
}

// A room fits a phone (item 10, plan-review gap 3): its picture shrinks to a 72 px band while the composer has focus,
// while the person reads back through the chat, and always on a short screen or a phone on its side (roomScenes.js
// roomBanded), with the same single height transition the own chat's band uses. Reading back is the person's own
// scrolling (a wheel, a touch, a key) leaving the chat's end; the band's own change of height, which moves the chat
// under it, never counts. A Mercbot cloud at the top-left goes back to Mercbot in one tap, whatever the size.
const composing = ref(false);
const readingBack = ref(false);
const viewport = ref({ width: 0, height: 0 });
const banded = computed(() => Boolean(shownRoom.value) && roomBanded({ composing: composing.value, readingBack: readingBack.value, ...viewport.value }));
// How wide the room's picture is drawn: the screen less the header's sides.
const sceneWidth = computed(() => (viewport.value.width ? Math.max(0, viewport.value.width - 32) : 1200));
const READ_BACK_PX = 4;
const NUDGE_COUNTS_MS = 1000;
let nudgedAt = 0;
const measure = () => { viewport.value = { width: window.innerWidth || 0, height: window.innerHeight || 0 }; };
const nudged = () => { nudgedAt = Date.now(); };
// The keys that scroll the chat, pressed outside a text field: only these make the next scroll the person's. Enter in a
// card's field (a room renamed), its change then landing in the chat and the chat scrolling to it, is no reading back.
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);
function keyNudged(event) {
  if (!SCROLL_KEYS.has(event.key)) return;
  if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable='true']")) return;
  nudged();
}
// Where the chat is scrolled to is read in the next frame, once its layout is done anyway: read in the scroll itself it
// forced a layout of its own, a long frame on a slow phone (plan item 14). One read a frame, whatever the scrolls.
let scrollFrame = 0;
let scrolledAt = 0;
let scrolledChat = null;
// A change of size the person's scrolling asks for (Mercbot's band, a room's band, as they read back) waits until the
// chat stands still: no scroll for SETTLES_MS and no finger on the screen. Made mid-scroll, the browser's own glide (a
// wheel's, a flick's) carried on from where it began, and the chat under the reader moved with the header's change
// (plan item 14; the owner: "tricky if the human decides to just scroll"); made once it's still, the reader's place is
// kept exactly (useChatScroll's keepPlace).
const SETTLES_MS = 150;
let stillTimer = null;
let wantsUse = false;
let wantsBack = false;
function stillLater() {
  clearTimeout(stillTimer);
  stillTimer = setTimeout(() => {
    if (touching) {
      stillLater();
      return;
    }
    if (wantsUse) used();
    if (wantsBack) readingBack.value = true;
    wantsUse = false;
    wantsBack = false;
  }, SETTLES_MS);
}
onBeforeUnmount(() => clearTimeout(stillTimer));
function scrolled(event) {
  const scroller = event.target instanceof Element ? event.target.closest(".mb-chat__scroller") : null;
  if (!scroller) return;
  scrolledChat = scroller;
  scrolledAt = Date.now();
  if (inUse.value) restLater();
  if (wantsUse || wantsBack) stillLater();
  // readable-check: allow method-probe - platform object: with no frames (a server's render) it's read at once
  if (typeof requestAnimationFrame !== "function") readScroll();
  else if (!scrollFrame) scrollFrame = requestAnimationFrame(readScroll);
}
function readScroll() {
  scrollFrame = 0;
  const away = scrolledChat.scrollHeight - scrolledChat.scrollTop - scrolledChat.clientHeight;
  if (away <= READ_BACK_PX) {
    readingBack.value = false;
    wantsBack = false;
  } else if (scrolledAt - nudgedAt < NUDGE_COUNTS_MS && !readingBack.value) {
    wantsBack = true;
    stillLater();
  }
}
onBeforeUnmount(() => scrollFrame && cancelAnimationFrame(scrollFrame));
watch(roomId, () => { readingBack.value = false; });
// The room's picture in words (plan item 18, sceneWords.js), its region's name: where the person is, who's here and who's
// at work.
const roomSummary = computed(() => (shownRoom.value ? sceneSummary({
  chat: shownRoom.value, title: props.roomTitle, me: props.me, guide: face.value, scene: sceneOfChat(shownRoom.value, props.roomTitle), working: props.working
}) : ""));
/** The cloud at the top-left: back to Mercbot's own chat. */
const goHome = () => emit("act", "own");

/**
 * Doors under Mercbot (plan item 11, P19, MercbotDoorRow.vue): in his own chat, the three places the person most likely
 * wants and All rooms, from the shell's one waiting model (useAmazingShell.js provides them; none outside the shell).
 * After a move from one room straight to another, the room left parks as a door beside the cloud for 30 seconds (or
 * until the next move): through it is the same move back, as the browser's Back is (each move is a history entry).
 * @type {typeof NO_DOORS}
 */
const doorway = inject(DOORS_KEY, NO_DOORS);
// Only once he shows: nothing pops in before him as the page opens.
const doorsShown = computed(() => doorway.on && !shownRoom.value && !props.den && Boolean(face.value));
const returnDoor = ref(null);
let returnTimer = null;
let roomLeft = shownRoom.value ? { id: String(shownRoom.value.id), title: props.roomTitle } : null;
watch(roomId, () => {
  clearTimeout(returnTimer);
  returnDoor.value = returnDoorAfter(roomLeft, shownRoom.value);
  roomLeft = shownRoom.value ? { id: String(shownRoom.value.id), title: props.roomTitle } : null;
  if (returnDoor.value) returnTimer = setTimeout(() => { returnDoor.value = null; }, RETURN_DOOR_MS);
});
/** Through the return door: the room left, as any door goes in. */
function goBack() {
  const to = returnDoor.value;
  if (!to) return;
  returnDoor.value = null;
  emit("act", { thing: "door", action: "goto", place: { to } });
}
onBeforeUnmount(() => clearTimeout(returnTimer));

/**
 * Calls from other rooms (plan item 17, P18; useRoomCalls.js keeps them, MercbotRoomCall.vue draws them in a layer
 * over everything, and the header's polite live region says the newest, item 18): a call ringing wakes Mercbot (P17). Go there opens the room, and its picture grows from the call's
 * box into place (morph.js, the box noted as it was tapped).
 * @type {typeof NO_CALLS}
 */
const callway = inject(CALLS_KEY, NO_CALLS);
watch(() => callway.rang.value, () => wake());
// readable-check: allow method-probe - platform object: there is no page outside a browser
const sceneHere = () => (typeof Element !== "undefined" && header.value instanceof Element ? header.value.querySelector(".mb-scene") : null);
watch(roomId, () => nextTick(() => {
  const from = takeRect("call");
  if (from) holdFlight(layers, morphFrom(from, sceneHere(), { fade: true }));
}), { flush: "post" });

// Big while the chat isn't in use (the owner, 21 Dec 2026: "When NOT in use, I want the bot to take more space, MUCH
// more space, half the screen. Then when you start typing, it moves up and you see a lot more of the chat. Then when
// you stop typing, after like 10 seconds, the bot is big again"): in the person's own chat, half the screen and the
// cloud big, until they type, start to type or scroll back through the conversation; then the short band, until ten
// seconds pass with none of that. Both sizes are the same drawing: the band scales the big cloud down, the change played
// as one move of each piece (below). It grows big again only once the chat is at its end and nothing is
// typed in the composer (P17): ten seconds on, if the person is still reading back or has a message half written, it
// stays the band, and looks again ten seconds after their next scroll or keystroke.
const RESTS_AFTER_MS = 10000;
const inUse = ref(false);
let useTimer = null;
/**
 * The chat's places for cards: a card open in his chat is the chat in use too. On a phone half the screen for him left a
 * card a sliver between him and the composer (360 by 640), so it gets the band's room, and he's big again once it closes.
 * @type {import("./chatCardHost.js").ChatCardHost}
 */
const cardHost = inject(CHAT_CARD_HOST_KEY, NO_CHAT_CARD_HOST);
// On a short screen or a phone on its side (roomBanded's own rule for a room's picture) half the screen would leave the
// conversation no room under him: Mercbot's chat keeps the band there, and while a card is open in it.
const big = computed(() => !shownRoom.value && !inUse.value && !roomBanded(viewport.value) && !(cardHost.cardsShown?.value > 0));

// Each change of size is one layout, played by transform alone, the reader's place in the chat kept (useHeaderResize.js).
const sizeKey = computed(() => {
  if (shownRoom.value) return banded.value ? "room-band" : "room";
  return big.value ? "big" : "band";
});
useHeaderResize({
  header,
  look: () => `${sizeKey.value}|${doorsShown.value}`,
  place: () => `${roomId()}|${props.den}|${shownOwnChat.value}`,
  inRoom: () => Boolean(shownRoom.value),
  reduced: () => quiet
});
function chatAtRest() {
  const scroller = document.querySelector(".mb-chat__scroller");
  const composer = document.querySelector("textarea.mb-composer__input");
  const atEnd = !scroller || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 4;
  return atEnd && !composer?.value;
}
// Never back to big mid-gesture (the owner, 21 Dec 2026: "tricky if the human decides to just scroll"): any scroll of the
// chat while he's the band (a wheel, a drag, the chat still gliding after a flick) starts the ten seconds again, and a
// finger still on the screen holds them; a scroll that isn't the person's (the chat kept in place as he changes size)
// never makes him the band, so he never shrinks and grows back and forth while the chat moves.
let touching = false;
const fingers = (event) => { touching = Number(event.touches?.length) > 0; };
function restLater() {
  clearTimeout(useTimer);
  useTimer = setTimeout(() => {
    if (touching) restLater();
    else if (chatAtRest()) inUse.value = false;
  }, RESTS_AFTER_MS);
}
function used() {
  inUse.value = true;
  restLater();
}
function wrote(event) {
  stirred();
  if (event.target instanceof Element && event.target.closest("textarea, [contenteditable='true']")) used();
}
function scrolling(event) {
  stirred();
  nudged();
  if (!(event.target instanceof Element && event.target.closest(".mb-chat__scroller"))) return;
  // In use from now (his ten seconds of rest wait for it), but the band once the chat stands still (stillLater).
  if (inUse.value) restLater();
  else {
    wantsUse = true;
    stillLater();
  }
}
onMounted(() => {
  quiet = pageMatchesMedia("(prefers-reduced-motion: reduce)");
  window.addEventListener("pointermove", pointed, { passive: true });
  window.addEventListener("pointerdown", stirred, { passive: true });
  window.addEventListener("keydown", stirred, { passive: true });
  window.addEventListener("touchstart", stirred, { passive: true });
  for (const type of ["touchstart", "touchend", "touchcancel"]) window.addEventListener(type, fingers, { passive: true });
  window.addEventListener("focusin", typed);
  window.addEventListener("focusout", typed);
  window.addEventListener("input", wrote);
  window.addEventListener("wheel", scrolling, { passive: true });
  window.addEventListener("touchmove", scrolling, { passive: true });
  window.addEventListener("keydown", keyNudged, { passive: true });
  window.addEventListener("scroll", scrolled, { capture: true, passive: true });
  window.addEventListener("resize", measure, { passive: true });
  measure();
  if (!quiet) moodLater();
  stirredAt = Date.now();
  if (props.state === "idle") sleepIn(SLEEPS_AFTER_MS);
  nextTick(flyHere);
});
onBeforeUnmount(() => {
  window.removeEventListener("pointermove", pointed);
  window.removeEventListener("pointerdown", stirred);
  window.removeEventListener("keydown", stirred);
  window.removeEventListener("touchstart", stirred);
  for (const type of ["touchstart", "touchend", "touchcancel"]) window.removeEventListener(type, fingers);
  window.removeEventListener("focusin", typed);
  window.removeEventListener("focusout", typed);
  window.removeEventListener("input", wrote);
  window.removeEventListener("wheel", scrolling);
  window.removeEventListener("touchmove", scrolling);
  window.removeEventListener("keydown", keyNudged);
  window.removeEventListener("scroll", scrolled, { capture: true });
  window.removeEventListener("resize", measure);
  clearTimeout(useTimer);
  clearTimeout(sleepTimer);
  if (frame) cancelAnimationFrame(frame);
  clearTimeout(gazeTimer);
  clearTimeout(pleasedTimer);
  clearTimeout(moodTimer);
  clearTimeout(lidTimer);
});
</script>

<template>
  <header ref="header" class="mb-amazing" :class="[shownRoom ? 'mb-amazing--room' : big ? 'mb-amazing--big' : 'mb-amazing--band', { 'mb-amazing--asleep': asleep, 'mb-amazing--room-band': banded, 'mb-amazing--doors': doorsShown }]">
    <MercbotRoomScene v-if="shownRoom" :chat="shownRoom" :me="me" :title="roomTitle" :guide="face" :state="asleep ? 'asleep' : shown" :band="banded" :width="sceneWidth" :working="working" :manages="manages" :glint="glint" role="region" :aria-label="roomSummary" @act="emit('act', $event)" />
    <!-- In a room, Mercbot's cloud at the top-left, always: back to Mercbot. -->
    <button v-if="shownRoom" type="button" class="mb-amazing__home" :aria-label="`Back to ${bot?.name || 'Mercbot'}`" @click="goHome">
      <MercbotTinyCloud :color="BRAND_ORANGE" :size="34" />
    </button>
    <!-- The room left, parked beside the cloud for a moment after a move from room to room: the way back. -->
    <Transition name="mb-amazing-return">
      <MercbotTappable v-if="shownRoom && returnDoor" kind="door" spot="return" :place="{ to: returnDoor }" class="mb-amazing__return" @act="goBack">
        <MercbotSceneThumb :title="returnDoor.title" />
      </MercbotTappable>
    </Transition>
    <template v-if="!shownRoom">
      <div v-if="face" class="mb-amazing__spot">
        <div class="mb-amazing__flight" data-mercbot-face>
          <div class="mb-amazing__float" :class="{ 'mb-amazing__float--asleep': asleep }">
            <div ref="lean" class="mb-amazing__lean">
              <div :key="moveKey" class="mb-amazing__move" :class="move && `mb-amazing__move--${move}`">
                <MercbotTappable kind="mercbot" :place="{ guideName: bot?.name }" class="mb-amazing__face" @act="tappedMercbot">
                  <MercbotAvatar :bot="face" :size="CLOUD" :state="shown" :gaze="asleep ? RESTING_GAZE : gaze" :lid="eyes" />
                </MercbotTappable>
              </div>
            </div>
            <span v-if="asleep" class="mb-amazing__z" aria-hidden="true">z</span>
          </div>
        </div>
      </div>
      <span v-if="bot" class="mb-amazing__name">{{ bot.name }}<span v-if="pocket?.homeName" class="mb-amazing__home-name">{{ pocket.homeName }}</span></span>
      <!-- The chat's computer, small, a little desktop computer beside its bot (plan items 23, 25); a press on its picture falls through to it. -->
      <div v-if="shownOwnChat" class="mb-amazing__monitor">
        <MercbotDeskComputer :colours="MONITOR_COLOURS" />
        <MercbotTappable kind="screen" spot="monitor" :place="monitorPlace" class="mb-amazing__monitor-button" @act="emit('act', $event)" />
        <MercbotScreenSlot class="mb-amazing__monitor-screen" :chat-id="shownOwnChat" :glass="MONITOR_COLOURS.glass" :light="false" @power="monitorPower = $event" />
      </div>
      <!-- Doors to the places most likely next (plan item 11): under him when he's big, at the band's right end. -->
      <MercbotDoorRow v-if="doorsShown && doorway.doors.value.length" class="mb-amazing__doors" :doors="doorway.doors.value" :band="!big" @act="emit('act', $event)" />
      <!-- No rooms yet: one door, Start a room (plan item 13). -->
      <MercbotStartRoomDoor v-else-if="doorsShown" class="mb-amazing__doors" @act="emit('act', $event)" />
    </template>
    <!-- His hint, said from his cloud; in a room, whose picture fills the header, said to a screen reader alone (the
         things glint and show their names instead). -->
    <p v-if="hint" class="mb-amazing__hint" :class="{ 'd-sr-only': shownRoom }" role="status">{{ hint }}</p>
    <!-- Calls from other rooms (plan item 17), over everything, just under this header; each heard as it comes, never
         taking the focus (item 18). -->
    <p class="d-sr-only" aria-live="polite">{{ callway.announcement.value }}</p>
    <Teleport v-if="callway.on && callway.shown.value.calls.length" to="body">
      <MercbotRoomCall v-bind="callway.shown.value" :quiet="callway.quiet.value" :under="header" @go="callway.goThere" @dismiss="callway.dismiss" />
    </Teleport>
    <MercbotMenu v-model="menuShown" location="bottom end" :target="opener || undefined" :close-on-content-click="false">
      <template #activator="{ props: menuButton }">
        <v-btn class="mb-amazing__menu" v-bind="menuButton" icon="$menu" :variant="shownRoom ? 'flat' : 'text'" aria-label="Here" />
      </template>
      <template #default="{ menu: list }">
        <MercbotAmazingMenu v-if="menuShown" v-bind="list" :menu="menu" :pocket="pocket" @act="picked" />
      </template>
    </MercbotMenu>
  </header>
</template>

<style scoped>
/* In the person's own chat: the cloud with its name beside it, in a short band, so the conversation keeps the room (the
   owner, 21 Dec 2026: "tighten the vertical space used by the bot"); in a room, the room's place across the top. */
.mb-amazing {
  --mb-spot-x: -56px;
  --mb-spot-y: 0px;
  --mb-spot-s: 0.367;

  position: relative;
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
}

/* In the person's own chat the band or half the screen, its height taken at once (its change played by transform and
   clip, useHeaderResize.js); the cloud and its name sit on its middle, placed by transforms alone. Where the cloud sits, each
   size says once (--mb-spot-x, -y and -s: its move from the middle and its scale), so his hint can say it from there. */
.mb-amazing--band,
.mb-amazing--big {
  height: 108px;
  /* Over the chat under it, so his pieces travelling from a taller header to the band stay seen on their way. */
  z-index: 1;
}

.mb-amazing--big {
  height: max(280px, 50dvh);
}

/* Their change of place plays from where they were (useHeaderResize.js, morphFrom), not as a transition. */
.mb-amazing__spot,
.mb-amazing__name {
  position: absolute;
  top: 50%;
  left: 50%;
  will-change: transform;
}

.mb-amazing__spot {
  width: 240px;
  height: 240px;
  margin: -120px 0 0 -120px;
  transform: translate(var(--mb-spot-x), var(--mb-spot-y)) scale(var(--mb-spot-s));
}

.mb-amazing--big {
  --mb-spot-x: 0px;
  --mb-spot-y: -28px;
  --mb-spot-s: 1;
}

.mb-amazing__name {
  transform: translate(4px, -50%);
  white-space: nowrap;
}

.mb-amazing--big .mb-amazing__name {
  transform: translate(-50%, 104px) scale(1.35);
}

.mb-amazing--room {
  flex-direction: column;
  gap: 4px;
  height: 256px;
  padding: 12px 16px 4px;
  overflow: hidden;
}

/* The room's picture fills the header, so it shrinks with it. */
.mb-amazing--room :deep(.mb-scene) {
  height: 100%;
}

/* A room as its band (item 10): 72 px, its change played as the own chat's band's is. */
.mb-amazing--room.mb-amazing--room-band {
  height: 72px;
  padding-top: 8px;
  padding-bottom: 8px;
}

/* In a room, Mercbot's cloud: back to Mercbot, at the top-left inside the screen's safe area, at least 44 px. */
.mb-amazing__home {
  position: absolute;
  top: calc(12px + env(safe-area-inset-top));
  left: calc(8px + env(safe-area-inset-left));
  z-index: 2;
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  border: 0;
  border-radius: 50%;
  background: rgba(var(--v-theme-surface), 0.85);
  cursor: pointer;
}

.mb-amazing__home:hover {
  background: rgb(var(--v-theme-surface-container-high));
}

.mb-amazing__home:focus-visible {
  outline: 3px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

/* Each motion its own layer, moved by the compositor alone: the float, the lean, the hop or bounce. */
.mb-amazing__flight,
.mb-amazing__float,
.mb-amazing__lean,
.mb-amazing__move {
  will-change: transform;
}

.mb-amazing__float {
  animation: mb-amazing-float 5.2s ease-in-out infinite;
}

.mb-amazing__lean {
  transition: transform 450ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.mb-amazing__move--hop {
  animation: mb-amazing-hop 650ms cubic-bezier(0.3, 0, 0.3, 1);
}

.mb-amazing__move--bounce {
  animation: mb-amazing-bounce 800ms cubic-bezier(0.3, 0, 0.3, 1);
}

/* Asleep (P17): settled a little lower, breathing slowly in place of the float, dimmed a touch; a "z" rising from his
   head and fading, for two minutes (40 breaths of 3 s), then nothing moves but the breathing. Waking: a stretch and a
   little shake. */
.mb-amazing__float--asleep {
  opacity: 0.92;
  transform-origin: 50% 90%;
  animation: mb-amazing-breathe 4s ease-in-out infinite;
}

.mb-amazing__z {
  position: absolute;
  top: 10px;
  right: 30px;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 34px;
  font-weight: 600;
  line-height: 1;
  opacity: 0;
  pointer-events: none;
  will-change: transform, opacity;
  animation: mb-amazing-z 3s ease-out 40 forwards;
}

.mb-amazing__move--stretch {
  transform-origin: 50% 90%;
  animation: mb-amazing-stretch 360ms cubic-bezier(0.3, 0, 0.3, 1);
}

/* While he sleeps, the room's own motion (rain, steam, a fan, drifting clouds) holds still too; his own "z" goes on. */
.mb-amazing--asleep :deep(.mb-scene *:not(.mb-face__zz)) {
  animation-play-state: paused;
}

@keyframes mb-amazing-breathe {
  0%, 100% { transform: translateY(6px) scaleY(1); }
  50% { transform: translateY(9px) scaleY(1.02); }
}

@keyframes mb-amazing-z {
  0% { transform: translate(0, 0) scale(0.8); opacity: 0; }
  25% { opacity: 1; }
  100% { transform: translate(14px, -36px) scale(1.15); opacity: 0; }
}

@keyframes mb-amazing-stretch {
  0% { transform: scaleY(0.92) rotate(0); }
  45% { transform: scaleY(1.06) rotate(-3deg); }
  70% { transform: scaleY(1) rotate(3deg); }
  100% { transform: scaleY(1) rotate(0); }
}

@keyframes mb-amazing-float {
  0%, 100% { transform: translateY(0) rotate(-2deg); }
  50% { transform: translateY(-8px) rotate(2deg); }
}

@keyframes mb-amazing-hop {
  0% { transform: translateY(0) scale(1, 1); }
  20% { transform: translateY(2px) scale(1.06, 0.94); }
  50% { transform: translateY(-18px) scale(0.96, 1.04); }
  80% { transform: translateY(1px) scale(1.04, 0.96); }
  100% { transform: translateY(0) scale(1, 1); }
}

@keyframes mb-amazing-bounce {
  0% { transform: scale(1); }
  30% { transform: scale(1.08) rotate(-4deg); }
  60% { transform: scale(0.97) rotate(3deg); }
  100% { transform: scale(1) rotate(0); }
}

.mb-amazing__name {
  font-size: 20px;
  font-weight: 600;
  line-height: 28px;
}

/* The home's name, small, under Mercbot's. */
.mb-amazing__home-name {
  display: block;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
  font-weight: 400;
  line-height: 16px;
}

/* Mercbot's "tap me" on his first appearances: a small speech bubble at rest (no motion of its own), said from his cloud
   into the free space at its right, its foot level with the cloud's middle and its pointed corner at him; never over the
   doors at the header's foot, his name, his computer, the ☰ or the chat. Narrow, it wraps; in the band, where his name
   is beside him, it's said left of his computer, and not at all on a narrower band, which has no free space, nor over a
   room's picture (to a screen reader alone there). */
.mb-amazing__hint {
  position: absolute;
  top: 50%;
  left: 50%;
  z-index: 1;
  max-width: calc(50% - var(--mb-spot-x) - 120px * var(--mb-spot-s) - 12px);
  margin: 0;
  padding: 6px 12px;
  border-radius: 16px 16px 16px 4px;
  background: rgb(var(--v-theme-secondary-container));
  color: rgb(var(--v-theme-on-secondary-container));
  font-size: 14px;
  line-height: 20px;
  transform: translate(calc(var(--mb-spot-x) + 120px * var(--mb-spot-s) + 4px), calc(var(--mb-spot-y) - 100%));
  pointer-events: none;
}

.mb-amazing--band .mb-amazing__hint {
  right: calc(50% + 226px);
  left: auto;
  max-width: calc(50% - 234px);
  border-radius: 16px 16px 4px;
  transform: translateY(-50%);
}

@media (max-width: 959px) {
  .mb-amazing--band .mb-amazing__hint {
    display: none;
  }
}

@media (max-width: 599px) {
  .mb-amazing__hint {
    padding: 4px 8px;
    font-size: 12px;
    line-height: 16px;
  }
}

/* Its look changes at once with the place (flat in a room, the accent's colour): Vuetify's button eases its background
   and shadow, which the browser repaints frame by frame on the page's own thread, through Mercbot's flight in (plan
   item 14). Its moves stay. */
.mb-amazing__menu {
  position: absolute;
  top: 12px;
  right: 12px;
  z-index: 1;
  transition-property: transform, opacity;
}

/* The door row (plan item 11). Big: Mercbot, his name and the monitor move up and a little smaller, the doors under
   them at the foot of the header (its height a little more at least, never less than half the screen). The band: the
   doors at its right end, left of the ☰, All rooms alone where it's narrower; a phone's band has no room for them
   beside Mercbot and his monitor, and its menu reaches every room. */
.mb-amazing__doors {
  position: absolute;
  z-index: 1;
}

.mb-amazing--big.mb-amazing--doors {
  height: max(300px, 50dvh);
}

.mb-amazing--big .mb-amazing__doors {
  bottom: 8px;
  left: 50%;
  transform: translateX(-50%);
}

.mb-amazing--big.mb-amazing--doors {
  --mb-spot-y: -74px;
  --mb-spot-s: 0.55;
}

.mb-amazing--big.mb-amazing--doors .mb-amazing__name {
  transform: translate(-50%, 0) scale(1.1);
}

.mb-amazing--big.mb-amazing--doors .mb-amazing__monitor {
  transform: translate(0, -74px);
}

.mb-amazing--band .mb-amazing__doors {
  top: 18px;
  right: 68px;
}

@media (min-height: 760px) {
  .mb-amazing--big.mb-amazing--doors {
    --mb-spot-s: 0.85;
  }

  .mb-amazing--big.mb-amazing--doors .mb-amazing__name {
    transform: translate(-50%, 36px) scale(1.2);
  }

  .mb-amazing--big.mb-amazing--doors .mb-amazing__monitor {
    transform: translate(0, -74px) scale(1.2);
  }
}

@media (max-width: 959px) {
  .mb-amazing--band .mb-amazing__doors :deep(.mb-doors__door:not(:last-child)) {
    display: none;
  }
}

@media (max-width: 599px) {
  .mb-amazing--band .mb-amazing__doors {
    display: none;
  }
}

/* The return door: a small picture of the room left, beside the cloud, fading in and out. */
.mb-amazing__return {
  position: absolute;
  top: calc(14px + env(safe-area-inset-top));
  left: calc(64px + env(safe-area-inset-left));
  z-index: 2;
  width: 72px;
  height: 44px;
  overflow: hidden;
  border: 2px solid rgb(var(--v-theme-surface));
  border-radius: 10px;
}

.mb-amazing__return :deep(.mb-scene-thumb) {
  height: 100%;
  border-radius: 0;
}

.mb-amazing-return-enter-active,
.mb-amazing-return-leave-active {
  transition: opacity 200ms cubic-bezier(0.4, 0, 0.2, 1);
}

.mb-amazing-return-enter-from,
.mb-amazing-return-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .mb-amazing-return-enter-active,
  .mb-amazing-return-leave-active {
    transition: opacity 120ms linear;
  }
}

@media (max-width: 599px) {
  .mb-amazing__return {
    top: calc(10px + env(safe-area-inset-top));
  }
}

/* The small desktop computer beside Mercbot (plan item 23, MercbotDeskComputer.vue): left of his cloud, its monitor on
   his middle, growing and shrinking with it (useHeaderResize.js, morphFrom); its screen 5:3, as a room's slot is. Its power light is
   dim while the computer is off with no work to show, or couldn't start (the slot's own data-screen and data-work). */
.mb-amazing__monitor {
  position: absolute;
  top: 50%;
  right: calc(50% + 112px);
  width: 102px;
  height: 88px;
  margin-top: -40px;
  transform-origin: right center;
}

.mb-amazing__monitor:has(.mb-screen-slot[data-screen="dark"]:not([data-work])),
.mb-amazing__monitor:has(.mb-screen-slot[data-screen="cantstart"]) {
  --mb-desk-power: 0.25;
}

.mb-amazing--big .mb-amazing__monitor {
  transform: translate(-36px, -28px) scale(1.4);
}

.mb-amazing__monitor > .mb-amazing__monitor-button {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  border-radius: 6px;
}

/* On the drawing's glass: 6, 5, 90 by 54 of its 102 by 88. */
.mb-amazing__monitor-screen {
  inset: 5.68% 5.88% 32.95%;
}

@media (max-width: 599px) {
  .mb-amazing__monitor {
    right: calc(50% + 96px);
    width: 80px;
    height: 69px;
    margin-top: -31px;
  }

  .mb-amazing--big .mb-amazing__monitor {
    transform: translate(0, -28px);
  }

  /* Its own size on a phone, however tall: grown, it reached the screen's left edge (at least 12 px clear of it). */
  .mb-amazing--big.mb-amazing--doors .mb-amazing__monitor {
    transform: translate(0, -74px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .mb-amazing__monitor {
    transition: none;
  }
}

@media (max-width: 599px) {
  .mb-amazing--room {
    height: 232px;
    padding-top: 8px;
  }

  .mb-amazing__home {
    top: calc(8px + env(safe-area-inset-top));
  }

  .mb-amazing {
    --mb-spot-x: -48px;
    --mb-spot-s: 0.333;
  }

  .mb-amazing--big {
    --mb-spot-x: 0px;
    --mb-spot-s: 0.8;
  }

  .mb-amazing--big .mb-amazing__name {
    transform: translate(-50%, 80px) scale(1.2);
  }
}

@media (prefers-reduced-motion: reduce) {
  .mb-amazing__float,
  .mb-amazing__move--hop,
  .mb-amazing__move--bounce,
  .mb-amazing__move--stretch {
    animation: none;
  }

  /* Asleep with less motion: eyes closed, still, a "z" that stays. */
  .mb-amazing__z {
    opacity: 1;
    animation: none;
  }

  .mb-amazing__lean,
  .mb-amazing__spot,
  .mb-amazing__name {
    transition: none;
  }
}
</style>
