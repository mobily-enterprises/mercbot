import { SCREEN_SLOT, sceneThings } from "./tappables.js";

// A first visit shows what can be tapped (amazing mode; plan item 29, plan-review gap 6): drawn things read as decoration
// until someone shows they do something. On a device's first room, its things glint one after another, in reading order
// (left to right, the name sign beside the computer, the "+" last), 300 ms apart, each a three-pulse halo, so they
// overlap as a wave across the room, while Mercbot says one line; once per device (shellPreferences `firstLookSeen`).
// Reduced motion shows the things' labels in place of the pulses (MercbotRoomScene.vue).

/** How far apart the things glint, in ms. */
export const FIRST_LOOK_STEP_MS = 300;
/** How long one thing's halo lasts: three pulses of 800 ms (MercbotTappable.vue's glint). */
export const FIRST_LOOK_HALO_MS = 2400;
/** What Mercbot says meanwhile. */
export const FIRST_LOOK_LINE = "Everything here does something: tap the cabinet for files, the clock for tasks.";

/** The kinds of thing a scene draws, in the order they glint: by where they stand, the sign beside the computer, the "+" last. */
export function firstLookKinds(scene) {
  const drawn = sceneThings(scene).map((thing) => ({ kind: thing.kind, x: thing.x }));
  return [...drawn, { kind: "sign", x: SCREEN_SLOT.x - 13 }]
    .sort((a, b) => a.x - b.x)
    .map((thing) => thing.kind)
    .concat("plus");
}

/** When each thing glints, `{ kind, at }` (ms from the start), and when none does any more (`kind` ""). */
export function firstLookSchedule(kinds) {
  return [...kinds, ""].map((kind, index) => ({ kind, at: index * FIRST_LOOK_STEP_MS }));
}

/** A list of things glinting together: when each one's halo starts, `{ [kind]: ms }`, FIRST_LOOK_STEP_MS apart. */
export function firstLookGlints(kinds) {
  const glints = {};
  kinds.forEach((kind, index) => {
    if (kind && !Object.hasOwn(glints, kind)) glints[kind] = index * FIRST_LOOK_STEP_MS;
  });
  return glints;
}

/** How long glints last, in ms: until the last one's halo ends (0 for none). */
export function firstLookLength(glints) {
  const starts = Object.values(glints);
  return starts.length ? Math.max(...starts) + FIRST_LOOK_HALO_MS : 0;
}
