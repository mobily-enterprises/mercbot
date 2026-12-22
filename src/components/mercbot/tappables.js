import { reactive } from "vue";
import { ROOM_SCENES } from "@/theme/palettes.js";

// Tapping things is the main way to act in amazing mode (the owner, 21 Dec 2026; design P4, P5, P6): each place has a few
// drawn things, and each always means the same idea, wherever it's drawn. Mercbot is what you can do here; a door goes
// back to Mercbot, or to the room it leads to; the TV's remote or its screen is the room's computer; the filing cabinet
// its files; the clock its recurring tasks; the notice board what's pinned in it; the lamp mutes it; the name sign is its
// own card; the "+" invites; a person or bot standing there is them; a bubble is an app.
//
// Each kind of thing is defined here once: its name (what a screen reader says, and the peek's title), the line its peek
// says and its actions, each offered only where the person may take it. The first tap on a thing peeks (a small speech
// bubble naming it and its actions, MercbotPeek.vue); the second tap, or the peek's primary action, acts. A thing peeked
// at in the last 10 seconds acts on the next tap straight away: the person knows what it is by then. What an action does
// is the shell's, which runs the menu's tiles the same way, by the same ids ("own", "thisroom", "invite").

/** How long after its peek showed a thing acts on the next tap without peeking again, in ms. */
export const PEEK_RECENT_MS = 10_000;

/** The key a room scene provides its things' one peek under, so only one thing peeks at a time. */
export const TAPPABLE_HOST = "mercbot.tappables";

const guideOf = (place) => place?.guideName || "Mercbot";
const titleOf = (place) => place?.title || place?.chat?.title || "This room";
const always = () => true;
const mayInvite = (_place, rights) => Boolean(rights?.addPeople || rights?.addBots);
// An empty thing says so in its peek (plan item 29): `place.counts` holds what the room has of each (`files`, `tasks`,
// `pinned`) where it's known; a count of 0 is empty, one not known yet says what the thing is for.
const emptyOr = (place, what, empty, line) => (place?.counts?.[what] === 0 ? empty : line);

/**
 * The things, by kind: `name(place)`, the peek's `title(place)` and `line(place)`, and its
 * `actions`, each `{ id, label, primary?, available(place, rights) }`. `drawing` names the picture a scene draws for it.
 */
export const TAPPABLES = Object.freeze({
  mercbot: {
    kind: "mercbot",
    drawing: "mercbot",
    // His menu is his peek, grown into its tiles (plan item 6), so his first tap opens it, wherever he stands.
    atOnce: true,
    // His menu holds his pocket too (plan item 16): the person, their homes, and what they can do here.
    name: (place) => `${guideOf(place)}: you, your homes and what you can do here`,
    peek: { title: guideOf, line: () => "Everything you can do here, in one place.", actions: [{ id: "menu", label: "What can I do?", primary: true, available: always }] }
  },
  door: {
    kind: "door",
    drawing: "door",
    name: (place) => (place?.to ? `Door to ${place.to.title}` : `Door: back to ${guideOf(place)}`),
    peek: {
      title: () => "Door",
      line: (place) => (place?.to ? `Goes to ${place.to.title}.` : `Back to ${guideOf(place)}. You stay in this room.`),
      actions: [
        { id: "own", label: "Go back", primary: true, available: (place) => !place?.to },
        { id: "goto", label: "Go in", primary: true, available: (place) => Boolean(place?.to) }
      ]
    }
  },
  remote: {
    kind: "remote",
    drawing: "remote",
    name: () => "The computer's remote",
    peek: { title: () => "Computer", line: computerLine, actions: computerActions() }
  },
  screen: {
    kind: "screen",
    drawing: "screen",
    name: () => "Computer: watch it work, or take over",
    peek: { title: () => "Computer", line: computerLine, actions: computerActions() }
  },
  cabinet: {
    kind: "cabinet",
    drawing: "cabinet",
    name: () => "Filing cabinet: this room's files",
    peek: { title: () => "Files", line: (place) => emptyOr(place, "files", "No files here yet: drop one in the chat, or ask a bot to make one.", "This room's files."), actions: [{ id: "files", label: "Open files", primary: true, available: always }] }
  },
  clock: {
    kind: "clock",
    drawing: "clock",
    name: () => "Clock: this room's recurring tasks",
    peek: { title: () => "Recurring tasks", line: (place) => emptyOr(place, "tasks", "Nothing runs here on its own yet: ask a bot to do something every day or week.", "What runs here on its own, and when."), actions: [{ id: "tasks", label: "See them", primary: true, available: always }] }
  },
  board: {
    kind: "board",
    drawing: "board",
    name: () => "Notice board: what's pinned here",
    peek: { title: () => "Notice board", line: (place) => emptyOr(place, "pinned", "Nothing pinned yet: ask a bot to pin a page here.", "Pages and files pinned in this room."), actions: [{ id: "pinned", label: "See what's pinned", primary: true, available: always }] }
  },
  lamp: {
    kind: "lamp",
    drawing: "lamp",
    name: (place) => (place?.chat?.muted ? "Lamp: this room is muted" : "Lamp: mute this room"),
    peek: {
      title: () => "Lamp",
      line: (place) => (place?.chat?.muted ? "This room is muted: turn it on to hear from it again." : "Turn it off to mute this room."),
      actions: [
        { id: "mute", label: "Mute", primary: true, available: (place) => !place?.chat?.muted },
        { id: "unmute", label: "Unmute", primary: true, available: (place) => Boolean(place?.chat?.muted) }
      ]
    }
  },
  sign: {
    kind: "sign",
    drawing: "sign",
    name: (place) => `${titleOf(place)}: the room's card`,
    peek: { title: titleOf, line: () => "Its name, its people and bots, and how it's set.", actions: [{ id: "thisroom", label: "Open its card", primary: true, available: always }] }
  },
  plus: {
    kind: "plus",
    drawing: "plus",
    name: () => "Invite someone",
    peek: { title: () => "Invite someone", line: () => "Bring a person or a bot into this room.", actions: [{ id: "invite", label: "Invite", primary: true, available: mayInvite }] }
  },
  figure: {
    kind: "figure",
    drawing: "figure",
    name: (place) => (place?.member?.leader ? `${place.member.name}, the leader` : place?.member?.name || "Someone"),
    peek: {
      title: (place) => place?.member?.name || "Someone",
      line: figureLine,
      // Their card, a message (a bot's den, a quiet corner with a person), and the one likeliest next step (figureNext).
      actions: [
        { id: "card", label: "Card", primary: true, available: always },
        { id: "message", label: "Message", available: (place) => !place?.member?.mine },
        { id: "stop", label: "Stop", available: (place, rights) => figureNext(place, rights) === "stop" },
        { id: "leader", label: "Make leader", available: (place, rights) => figureNext(place, rights) === "leader" },
        { id: "takeout", label: "Take out", available: (place, rights) => figureNext(place, rights) === "takeout" }
      ]
    }
  },
  bubble: {
    kind: "bubble",
    drawing: "bubble",
    name: (place) => place?.app?.title || "An app",
    peek: { title: (place) => place?.app?.title || "An app", line: () => "An app.", actions: [{ id: "open", label: "Open", primary: true, available: always }] }
  }
});

// A person or bot standing in a room (P5): what their peek says of them.
function figureLine(place) {
  const member = place?.member;
  if (!member?.bot) return member?.mine ? "You, in this room." : "In this room.";
  if (member.working) return "Working on something now.";
  return member.leader ? "Leads this room: uses its computer and runs its routines." : "A bot in this room.";
}

/**
 * The likeliest next step with someone standing in a room, the one their peek offers after Card and Message (P5): Stop
 * while a bot works; else Make leader for a bot that doesn't lead, where the person may bring bots in; else Take out,
 * a bot by who may take bots out, a person (never the one looking) by who manages the room; else none.
 */
function figureNext(place, rights) {
  const member = place?.member;
  if (!member || member.mine) return null;
  if (member.bot) {
    if (member.working) return "stop";
    if (!member.leader && rights?.addBots) return "leader";
    return rights?.removeBots ? "takeout" : null;
  }
  return rights?.removeMembers ? "takeout" : null;
}

// The computer's switch (plan item 12): `place.computer` is what its small screen says it is (MercbotScreenSlot.vue's
// `power`): "off", "starting", "on", "failed", or "" before its state is heard. Off (or its start failed) it's turned
// on; otherwise it's made big, and while it's starting or on, turned off; on, it's taken over too.
function powerOf(place) {
  return place?.computer || "";
}
function offOrFailed(place) {
  return ["off", "failed"].includes(powerOf(place));
}
function running(place) {
  return ["starting", "on"].includes(powerOf(place));
}

/** What the computer's peek says, by what it is now. */
function computerLine(place) {
  if (offOrFailed(place)) return "It's off. Turn it on to use it.";
  return powerOf(place) === "starting" ? "It's starting." : "Watch it work, or take over.";
}

function computerActions() {
  return [
    { id: "turnon", label: "Turn on", primary: true, available: offOrFailed },
    { id: "watch", label: "Make big", primary: true, available: (place) => !offOrFailed(place) },
    { id: "turnoff", label: "Turn off", available: running },
    { id: "takeover", label: "Take over", available: (place) => powerOf(place) === "on" }
  ];
}

/** Every kind of thing, in the registry's order. */
export const TAPPABLE_KINDS = Object.freeze(Object.keys(TAPPABLES));

/** What a thing is called where it is: its button's `aria-label`. */
export function tappableName(kind, place) {
  return TAPPABLES[kind].name(place);
}

/** A thing's short label where it is, its peek's title: what a long press on the scene, or a still first look, shows. */
export function tappableLabel(kind, place) {
  return TAPPABLES[kind].peek.title(place);
}

/**
 * A thing's peek where it is: `{ title, line, actions }`, its actions those the person may take (`rights`, as
 * chatMenus.js's chatRights gives them), each `{ id, label, primary }`, the primary one first.
 */
export function peekOf(kind, place, rights) {
  const { peek } = TAPPABLES[kind];
  const actions = peek.actions.filter((action) => action.available(place, rights))
    .map(({ id, label, primary = false }) => ({ id, label, primary }))
    .sort((a, b) => Number(b.primary) - Number(a.primary));
  return { title: peek.title(place), line: peek.line(place), actions };
}

/** The action a second tap on a thing takes: its peek's first, or null when there's none the person may take. */
export function primaryActionOf(kind, place, rights) {
  return peekOf(kind, place, rights).actions[0]?.id ?? null;
}

/**
 * The one peek a place shows at a time: `open` is the thing peeking (its key, `<kind>:<spot>`), or null. `tap(key)`
 * answers "peek" when that tap opens its peek, or "act" when it acts: its peek is open, or showed in the last
 * PEEK_RECENT_MS, or it's a thing that acts at once (`atOnce`: Mercbot); `forget()` makes every thing peek again (another
 * room drawn in its place). `clock` tells the time in ms.
 * @param {() => number} [clock]
 */
export function peekHost(clock = Date.now) {
  const shown = new Map();
  return {
    open: null,
    tap(key) {
      if (TAPPABLES[String(key).split(":")[0]]?.atOnce) {
        this.open = null;
        return "act";
      }
      const recent = shown.has(key) && clock() - shown.get(key) < PEEK_RECENT_MS;
      if (this.open === key || recent) {
        this.open = null;
        return "act";
      }
      this.open = key;
      shown.set(key, clock());
      return "peek";
    },
    close() {
      this.open = null;
    },
    // Another place's things: each peeks again at its first tap.
    forget() {
      shown.clear();
    }
  };
}

/**
 * The header's one peek (MercbotAmazingHeader.vue): Mercbot's face and the header's doors act at their first tap (his
 * menu is his peek; a door goes), while the computer beside him or a den's bot is the computer's switch (plan item 12)
 * and peeks first, as a room's screen does (peekHost).
 * @param {() => number} [clock]
 */
export function headerPeekHost(clock = Date.now) {
  const things = reactive(peekHost(clock));
  return {
    get open() {
      return things.open;
    },
    tap: (key) => (String(key).startsWith("screen:") ? things.tap(key) : "act"),
    close: () => things.close(),
    forget: () => things.forget()
  };
}

/** How far a peek keeps from the thing and from the screen's edges, and its tail from its own corners, in px. */
const GAP = 8;
const TAIL_INSET = 16;

/**
 * Whether a scroll moves a thing out from under its peek: the page's own (the document, or the window), or a box that
 * holds the thing. Another box scrolling (the chat filling in under a room's picture) leaves the thing, and its peek, where
 * they are.
 * @param {EventTarget | null} target what scrolled
 * @param {Node} thing the thing's button
 */
export function scrollMovesThing(target, thing) {
  if (!target || target.nodeType === 9 || !("contains" in target)) return true;
  return target.contains(thing);
}

/**
 * Where a peek of `size` goes on a screen of `viewport` for a thing at `rect` (all in px, as the page lays them out):
 * under the thing, or above it where there's no room below, centred on it but kept on the screen; `tail` is where its
 * tail points from, along its top or bottom edge.
 */
export function peekPlacement(rect, viewport, size) {
  const middle = rect.left + rect.width / 2;
  const left = Math.round(Math.min(Math.max(GAP, middle - size.width / 2), viewport.width - GAP - size.width));
  const below = rect.top + rect.height + GAP + size.height <= viewport.height - GAP || rect.top - GAP - size.height < GAP;
  const top = Math.round(below ? rect.top + rect.height + GAP : rect.top - GAP - size.height);
  const tail = Math.round(Math.min(Math.max(TAIL_INSET, middle - left), size.width - TAIL_INSET));
  return { left, top, below, tail };
}

// Pressing an empty part of a room for LONG_PRESS_MS shows every thing's label for LABELS_MS (plan item 29), for anyone
// who wonders what the drawing holds.
export const LONG_PRESS_MS = 500;
export const LABELS_MS = 3000;

// The world a room scene is drawn in, in px.
const WORLD = Object.freeze({ w: 1200, h: 240 });
// A label is a line of text under its thing, or over it where the world ends too soon below.
const LABEL_ROOM = 26;
const LABEL_GAP = 4;

/**
 * Where each thing's label goes in the world, `{ kind, text, x, y, above }`: `x` its thing's middle, `y` the label's top
 * under the thing, or (`above`) its bottom over it.
 * @param {{ kind: string, x: number, y: number, w: number, h: number }[]} things
 * @param {object} place
 */
export function thingLabels(things, place) {
  return things.map(({ kind, x, y, w, h }) => {
    const above = y + h + LABEL_GAP + LABEL_ROOM > WORLD.h;
    return { kind, text: tappableLabel(kind, place), x: Math.round(x + w / 2), y: above ? y - LABEL_GAP : y + h + LABEL_GAP, above };
  });
}

// Where the room scenes put their things (design 4.2), in the scene's 1200 by 240 world.

/** The computer's screen slot, the same in every room scene: top centre, always in a phone's view. */
export const SCREEN_SLOT = Object.freeze({ x: 530, y: 20, w: 140, h: 84 });
/** What a phone sees of the world un-panned: the computer, the cabinet and the clock stand in it. */
export const PHONE_BAND = Object.freeze({ from: 430, to: 770 });

// The screen's box: the slot with the computer drawn around it.
const SCREEN = Object.freeze({ x: SCREEN_SLOT.x - 12, y: SCREEN_SLOT.y - 10, w: SCREEN_SLOT.w + 24, h: SCREEN_SLOT.h + 20 });

// A shape: an SVG tag and its attributes, `fill` and `stroke` naming one of the scene's colours (ROOM_SCENES).
const rect = (x, y, width, height, fill, more = {}) => ["rect", { x, y, width, height, fill, ...more }];
const circle = (cx, cy, r, fill, more = {}) => ["circle", { cx, cy, r, fill, ...more }];
const line = (d, stroke, width = 3, more = {}) => ["path", { d, stroke, "stroke-width": width, fill: "none", "stroke-linecap": "round", ...more }];
const shape = (d, fill, more = {}) => ["path", { d, fill, ...more }];

// The computer around the slot, in a scene's style: its frame, the slot's dark glass with a glint, and what holds it.
const screenIn = (frame, holder) => [
  rect(2, 2, SCREEN.w - 4, SCREEN.h - 8, frame, { rx: 6 }),
  rect(12, 10, SCREEN_SLOT.w, SCREEN_SLOT.h, "tvScreen", { rx: 2 }),
  line(`M24 22 l20 0 M24 30 l10 0`, "tvGlint", 3, { "stroke-opacity": 0.5 }),
  ...holder
];
// A clock face with its hands at ten past ten.
const face = (cx, cy, r, ring, dial) => [
  circle(cx, cy, r, ring),
  circle(cx, cy, r - 4, dial),
  line(`M${cx} ${cy} L${cx} ${cy - r + 9} M${cx} ${cy} L${cx + r - 11} ${cy - 3}`, "clockHand", 3),
  circle(cx, cy, 2.5, "clockHand")
];
// Paper notes pinned on a board.
const notes = (spots) => spots.flatMap(([x, y]) => [rect(x, y, 16, 14, "paper", { rx: 1 }), circle(x + 8, y + 2, 2.5, "pin")]);
// A remote lying on something, at `y`.
const remote = (x, y) => [rect(x, y, 40, 12, "remote", { rx: 6 }), circle(x + 8, y + 6, 2.5, "remoteButton"), circle(x + 18, y + 6, 2, "tvGlint"), circle(x + 26, y + 6, 2, "tvGlint")];

// The clock and the filing cabinet hang on the wall right of the computer, the same spots in every room: a room's things
// are drawn over who stands there, so none stands on the floor where they stand, and a 360 px phone sees both whole,
// the clock between the computer and the header's ☰, the cabinet under the ☰, clear of the name sign at the left.
const WALL_CLOCK = Object.freeze({ x: 683, y: 4, w: 44, h: 44 });
const WALL_CABINET = Object.freeze({ x: 690, y: 58, w: 64, h: 68 });
// Each scene's things: `{ kind, x, y, w, h, shapes }`, its box in the world (a button over it, at least 44 px each way)
// and its drawing in the box's own coordinates.
const THINGS = {
  neon: [
    { kind: "door", x: 12, y: 84, w: 68, h: 116, shapes: [rect(0, 12, 68, 104, "doorFrame"), rect(5, 17, 28, 99, "door", { stroke: "cyan", "stroke-opacity": 0.6 }), rect(35, 17, 28, 99, "door", { stroke: "cyan", "stroke-opacity": 0.6 }), rect(14, 0, 40, 10, "exit", { rx: 2 })] },
    { kind: "screen", ...SCREEN, shapes: screenIn("tv", [rect(4, 4, SCREEN.w - 8, SCREEN.h - 12, "none", { rx: 5, stroke: "cyan", "stroke-width": 3 })]) },
    { kind: "cabinet", ...WALL_CABINET, shapes: [rect(0, 0, 64, 68, "cabinet", { rx: 3 }), rect(4, 4, 27, 60, "cabinet", { stroke: "cyan", "stroke-width": 2 }), rect(33, 4, 27, 60, "cabinet", { stroke: "cyan", "stroke-width": 2 }), line("M25 28 v10 M39 28 v10", "pink", 2)] },
    { kind: "clock", ...WALL_CLOCK, shapes: face(22, 22, 20, "pink", "clock") },
    { kind: "board", x: 836, y: 26, w: 104, h: 66, shapes: [rect(0, 0, 104, 58, "board", { rx: 4, stroke: "pink", "stroke-width": 3 }), rect(10, 10, 36, 16, "paper"), rect(54, 10, 40, 38, "cyan", { "fill-opacity": 0.5 }), rect(10, 32, 36, 16, "paper"), line("M52 58 v8", "towers", 4)] },
    { kind: "lamp", x: 1080, y: 56, w: 48, h: 144, shapes: [line("M24 10 V144 M12 144 H36", "lampPole", 5), rect(6, 2, 36, 12, "lampPole", { rx: 6 }), circle(24, 18, 7, "lampShade")] }
  ],
  kitchen: [
    { kind: "door", x: 14, y: 40, w: 66, h: 136, shapes: [rect(0, 0, 66, 136, "doorFrame", { rx: 3 }), rect(6, 6, 54, 130, "door"), rect(14, 14, 38, 40, "glass", { rx: 3 }), circle(52, 80, 4, "knob")] },
    { kind: "screen", ...SCREEN, shapes: screenIn("tv", [rect(0, SCREEN.h - 6, SCREEN.w, 6, "counter")]) },
    { kind: "remote", x: 360, y: 128, w: 52, h: 44, shapes: remote(6, 30) },
    { kind: "cabinet", ...WALL_CABINET, shapes: [rect(0, 0, 64, 68, "cabinet", { rx: 4 }), rect(4, 4, 26, 60, "cabinetLine", { rx: 2 }), rect(34, 4, 26, 60, "cabinetLine", { rx: 2 }), circle(26, 34, 3, "knob"), circle(38, 34, 3, "knob")] },
    { kind: "clock", ...WALL_CLOCK, shapes: face(22, 22, 20, "clock", "clockFace") },
    { kind: "lamp", x: 292, y: 0, w: 56, h: 74, shapes: [line("M28 0 V40", "lampPole", 2), shape("M8 62 L48 62 L38 40 L18 40 Z", "lampShade"), circle(28, 64, 6, "lampBulb")] },
    { kind: "board", x: 1070, y: 56, w: 80, h: 140, shapes: [rect(0, 0, 80, 140, "board", { rx: 8 }), line("M0 52 H80", "boardFrame", 2), line("M68 18 v20 M68 64 v28", "boardFrame", 4), rect(12, 14, 18, 16, "paper", { rx: 1 }), circle(21, 14, 4, "pin"), rect(14, 66, 22, 18, "paper", { rx: 1 }), circle(25, 66, 4, "magnet")] }
  ],
  garden: [
    { kind: "door", x: 14, y: 118, w: 76, h: 82, shapes: [rect(0, 0, 10, 82, "doorFrame"), rect(66, 0, 10, 82, "doorFrame"), ...[18, 30, 42, 54].map((x) => rect(x, 14, 6, 60, "door")), rect(10, 22, 56, 6, "door"), rect(10, 56, 56, 6, "door")] },
    { kind: "screen", ...SCREEN, shapes: screenIn("tv", [line(`M40 ${SCREEN.h - 6} l-10 6 M${SCREEN.w - 40} ${SCREEN.h - 6} l10 6`, "doorFrame", 4)]) },
    { kind: "cabinet", ...WALL_CABINET, shapes: [shape("M0 22 L32 0 L64 22 Z", "cabinetLine"), rect(4, 20, 56, 48, "cabinet"), rect(20, 32, 24, 36, "door"), circle(39, 50, 2.5, "knob")] },
    { kind: "clock", ...WALL_CLOCK, shapes: face(22, 22, 20, "clock", "clockFace") },
    { kind: "board", x: 96, y: 92, w: 72, h: 104, shapes: [rect(32, 10, 8, 94, "doorFrame"), shape("M4 14 H60 L70 26 L60 38 H4 Z", "board"), shape("M68 48 H12 L2 60 L12 72 H68 Z", "board"), line("M14 26 h36 M22 60 h36", "boardFrame", 2)] },
    { kind: "lamp", x: 1040, y: 10, w: 50, h: 84, shapes: [line("M2 6 H48", "lampPole", 4), line("M10 6 V30 M20 6 V44 M30 6 V36 M40 6 V26", "lampPole", 1), rect(7, 30, 6, 24, "lampShade", { rx: 2 }), rect(17, 44, 6, 28, "lampShade", { rx: 2 }), rect(27, 36, 6, 22, "lampShade", { rx: 2 }), rect(37, 26, 6, 20, "lampShade", { rx: 2 })] }
  ],
  home: [
    { kind: "door", x: 14, y: 50, w: 70, h: 140, shapes: [rect(0, 0, 70, 140, "doorFrame", { rx: 3 }), rect(6, 6, 58, 134, "door"), rect(14, 16, 42, 44, "cabinetLine", { rx: 3 }), rect(14, 72, 42, 56, "cabinetLine", { rx: 3 }), circle(56, 72, 4, "knob")] },
    { kind: "screen", ...SCREEN, shapes: screenIn("tv", [rect(SCREEN.w / 2 - 14, SCREEN.h - 6, 28, 6, "tv")]) },
    { kind: "board", x: 336, y: 40, w: 72, h: 58, shapes: [rect(0, 0, 72, 58, "boardFrame", { rx: 4 }), rect(5, 5, 62, 48, "board", { rx: 2 }), ...notes([[10, 10], [40, 14], [20, 32]])] },
    { kind: "cabinet", ...WALL_CABINET, shapes: [rect(0, 0, 64, 68, "cabinet", { rx: 4 }), ...[4, 25, 46].map((y) => rect(4, y, 56, 18, "cabinetLine", { rx: 2 })), ...[13, 34, 55].map((y) => circle(32, y, 3, "knob"))] },
    { kind: "clock", ...WALL_CLOCK, shapes: face(22, 22, 20, "clock", "clockFace") },
    { kind: "remote", x: 744, y: 134, w: 56, h: 56, shapes: [rect(0, 22, 56, 6, "table", { rx: 2 }), line("M8 28 V56 M48 28 V56", "table", 4), ...remote(8, 10)] },
    { kind: "lamp", x: 1094, y: 42, w: 52, h: 160, shapes: [line("M26 28 V158 M8 158 H44", "lampPole", 5), shape("M2 30 L50 30 L38 2 L14 2 Z", "lamp")] }
  ],
  studio: [
    { kind: "door", x: 14, y: 56, w: 66, h: 140, shapes: [rect(0, 0, 66, 140, "doorFrame", { rx: 3 }), rect(6, 6, 54, 134, "door"), rect(16, 16, 34, 26, "glass", { rx: 3 }), circle(52, 76, 4, "knob")] },
    { kind: "screen", ...SCREEN, shapes: screenIn("tv", [rect(SCREEN.w / 2 - 10, SCREEN.h - 6, 20, 6, "tv")]) },
    { kind: "cabinet", ...WALL_CABINET, shapes: [rect(0, 0, 64, 68, "cabinet", { rx: 4 }), ...[4, 25, 46].map((y) => rect(4, y, 56, 18, "cabinetLine", { rx: 2 })), ...[11, 32, 53].map((y) => rect(24, y, 16, 4, "knob", { rx: 2 }))] },
    { kind: "clock", ...WALL_CLOCK, shapes: face(22, 22, 20, "clock", "clockFace") },
    { kind: "board", x: 96, y: 34, w: 76, h: 60, shapes: [rect(0, 0, 76, 60, "boardFrame", { rx: 4 }), rect(5, 5, 66, 50, "board", { rx: 2 }), ...notes([[10, 10], [44, 12], [26, 32]])] },
    { kind: "lamp", x: 1036, y: 98, w: 48, h: 52, shapes: [rect(8, 46, 28, 6, "lampPole", { rx: 3 }), line("M22 46 L14 24 L30 10", "lampPole", 4), shape("M24 4 L44 12 L36 26 Z", "lampShade")] }
  ],
  quiet: [
    // Its door is the one Mercbot waits behind, drawn with the corner; its button lies over it.
    { kind: "door", x: 884, y: 30, w: 132, h: 168, shapes: [] },
    { kind: "cabinet", x: 40, y: 120, w: 72, h: 76, shapes: [rect(0, 0, 72, 70, "cabinet", { rx: 4 }), rect(6, 6, 60, 26, "cabinetLine", { rx: 2 }), rect(6, 38, 60, 26, "cabinetLine", { rx: 2 }), circle(36, 19, 3, "knob"), circle(36, 51, 3, "knob"), line("M8 70 v6 M64 70 v6", "cabinet", 4)] },
    { kind: "board", x: 340, y: 40, w: 72, h: 54, shapes: [rect(0, 0, 72, 54, "boardFrame", { rx: 4 }), rect(5, 5, 62, 44, "board", { rx: 2 }), ...notes([[10, 10], [42, 12], [24, 28]])] },
    { kind: "lamp", x: 1136, y: 50, w: 48, h: 146, shapes: [line("M24 30 V144 M10 144 H38", "lampPole", 4), shape("M4 32 L44 32 L36 4 L12 4 Z", "lampShade")] }
  ]
};

/**
 * The things a scene draws, each `{ kind, x, y, w, h, shapes }`: its box in the 1200 by 240 world and its drawing, each
 * shape `[tag, attributes]` with its colours the scene's own. The studio's for a scene it doesn't know.
 * @param {string} scene
 */
export function sceneThings(scene) {
  const known = THINGS[scene] ? scene : "studio";
  const colours = ROOM_SCENES[known];
  const colour = (value) => (value === "none" ? value : colours[value]);
  return THINGS[known].map((thing) => ({
    ...thing,
    shapes: thing.shapes.map(([tag, attributes]) => [tag, {
      ...attributes,
      ...("fill" in attributes ? { fill: colour(attributes.fill) } : {}),
      ...("stroke" in attributes ? { stroke: colour(attributes.stroke) } : {})
    }])
  }));
}
