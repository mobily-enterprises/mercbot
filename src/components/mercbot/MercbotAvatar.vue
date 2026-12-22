<script>
// An idle face's glances and the Builder's pondering, each where in the rhythm it starts (`at`), where the irises go, in
// the face's units, and how much of the rhythm it takes; the gaze holds between them (D-44).
const LOOK_AROUND = Object.freeze([[0.14, -3, 0], [0.3, 0, 0], [0.44, 3, 0], [0.58, 1, -3], [0.7, 0, 0], [0.82, 0, 2.5], [0.93, 0, 0]]
  .map(([at, x, y]) => Object.freeze({ at, x, y, takes: 0.04 })));
// A face rests a minute after the last input in the tab, and the inputs that wake it.
const REST_MS = 60000;
const INPUTS = Object.freeze(["pointerdown", "pointermove", "keydown", "touchstart", "wheel", "scroll", "focusin"]);
const PONDER = Object.freeze([Object.freeze({ at: 0.38, x: 3, y: -3.5, takes: 0.12 }), Object.freeze({ at: 0.88, x: -3, y: -3, takes: 0.12 })]);

// The tab watched once for every face on the page (Review pass, 2026-12-11; each face had added eight listeners of its
// own): one listener per input for the faces that move (`moving`, which rest and wake), none while only still faces
// show, and one for the tab's visibility for every face (`all`). `lastInput` is when the tab last had an input while a
// face moved. A tab that is hidden moves nothing (2026-12-06): the page's root takes `mb-motion-paused`, which pauses
// every animation on the page (src/styles/mercbot.css), the faces' among them; the last face gone while the tab is hidden
// still clears it when the tab shows again.
// readable-check: allow module-state - shared resource: the tab's input and visibility, which every face on the page follows
const tab = { moving: new Set(), all: new Set(), lastInput: 0 };
const LISTENING = Object.freeze({ capture: true, passive: true });
function tabInput() {
  tab.lastInput = Date.now();
  for (const face of tab.moving) face.input();
}
function tabVisibility() {
  document.documentElement.classList.toggle("mb-motion-paused", document.visibilityState === "hidden");
  for (const face of tab.all) face.visibility();
}
/** Whether `face` follows the tab's input: the first face that moves adds the listeners, the last one gone takes them. */
function followInput(face, moves) {
  if (moves === tab.moving.has(face)) return;
  if (moves) {
    if (!tab.moving.size) for (const type of INPUTS) window.addEventListener(type, tabInput, LISTENING);
    tab.moving.add(face);
    return;
  }
  tab.moving.delete(face);
  if (tab.moving.size) return;
  tab.lastInput = 0;
  for (const type of INPUTS) window.removeEventListener(type, tabInput, { capture: true });
}
function joinTab(face, moves) {
  if (!tab.all.size) document.addEventListener("visibilitychange", tabVisibility);
  tab.all.add(face);
  followInput(face, moves);
}
function leaveTab(face) {
  followInput(face, false);
  tab.all.delete(face);
  if (tab.all.size) return;
  document.removeEventListener("visibilitychange", tabVisibility);
  if (document.visibilityState === "hidden") document.addEventListener("visibilitychange", tabVisibility, { once: true });
}
</script>

<script setup>
import { computed, h, onBeforeUnmount, onMounted, ref, useId, watch } from "vue";
import { useTheme } from "vuetify";
import { pageMatchesMedia } from "@/browser.js";
import { AVATAR_BLUSH, AVATAR_INK, AVATAR_TEAR, ON_IDENTITY } from "@/theme/palettes.js";
import { isBlack, resolveBotColor } from "./accent.js";
import { HAT, builderLid, eyeParts, n, shapeById } from "./avatarShapes.js";
import { partCentre } from "./avatarSparkles.js";
import { builderBotId } from "./builderBot.js";
import { useFaceTricks } from "./thinkingMotion.js";

// Our own bot avatar (D-44): a cloud in the bot's colour with two manga eyes of the cloud's own kind
// (avatarShapes.js). The eyes never blink or close (but amazing mode's sleeping Mercbot's, given `lid`: D-331): the irises and their sparkles look around inside
// them, and the cloud moves only while the bot thinks or works on a reply, when it plays tricks (a
// backflip, a spin, a bounce, a wobble, a twirl, a hop; D-228, thinkingMotion.js), none with `still`
// or reduced motion. States: idle (occasional glances left, right, up and
// down, out of step from bot to bot), hover and settled (looking at you), attention (sparkles
// twinkling), thinking (looking up, wondering), working (glancing side to side), concentrating
// (looking down at the work), happy (^ ^ eyes and rosy cheeks), asleep (dimmed, looking down, a
// "z"). `still` holds the eyes centred (the header chip, pickers). The home's Builder alone wears a
// propeller beanie and keeps a pondering face: a raised brow over one narrowed eye, its gaze turning
// slowly from one side to the other.
//
// Cheap to keep moving (2026-12-06, the owner's request): a still face is one drawing; a face that moves is a stack of
// layers, and every moving part is a layer of its own that the browser moves without drawing it again (transform and
// opacity only): the cloud; per eye its white, its iris (clipped to the white, once) and what lies over it; the happy
// face; the Builder's brow and hat; the "z". The face's box contains its paint, so nothing moving in it repaints the
// page around it, and while the tab is hidden nothing moves at all.
const props = defineProps({
  bot: { type: Object, required: true },
  size: { type: Number, default: 22 },
  state: { type: String, default: "idle" },
  still: { type: Boolean, default: false },
  // Where an idle face looks instead of glancing around (amazing mode's Mercbot following the pointer, D-322): its irises'
  // offset in the face's units, about -3.5 to 3.5 each way, or null to glance around as usual.
  gaze: { type: Object, default: null },
  // Amazing mode's Mercbot alone (D-322; the owner, 21 Dec 2026: "half blinks and eye expression changes are fine"):
  // lids over its eyes, "open" (out of sight), "half" (a sleepy half-blink), "narrow" (a sly look) or "closed" (asleep:
  // the owner, 21 Dec 2026, D-331 amending D-44, his eyes may close only while he sleeps); null, no lids, so every other
  // face's eyes never close (D-44).
  lid: { type: String, default: null }
});

const EYE_X = [36, 64];
// The box that contains the face's paint reaches BLEED units past the face all round, so the blowing cloud's wind and
// the "z" at the top of its float are drawn whole, as before.
const BLEED = 4;
const uid = useId().replace(/[^\w-]/gu, "");

const theme = useTheme();
const colors = computed(() => resolveBotColor(props.bot.color, theme.current.value.colors));
// Lines and solid eyes are ink, or white on a black cloud in the light theme.
const line = computed(() => (isBlack(props.bot.color) && !theme.current.value.dark ? ON_IDENTITY : AVATAR_INK));
const mood = computed(() => (props.still ? "idle" : props.state));
const shape = computed(() => shapeById(props.bot.shape));
const eyeShift = computed(() => `translate(0 ${(shape.value.eyeY || 46) - 46})`);
const thinker = computed(() => Boolean(builderBotId.value) && String(props.bot.id) === String(builderBotId.value));
const trick = useFaceTricks(() => !props.still && (props.state === "thinking" || props.state === "working"));
// Resting (2026-12-06, the owner's request): a minute after the last input in the tab (pointer, key, touch, scroll,
// focus) an idle face rests, its eyes gliding to the centre (the Builder's up to one side, as its still face holds them)
// and an asleep face's "z" holding still, so a tab nobody is using draws nothing; the next input wakes it. A bot doing
// something (thinking, working, asking for attention) keeps its motion.
const resting = ref(false);
const classes = computed(() => [
  "mb-face",
  `mb-face--${mood.value}`,
  ...(props.still ? ["mb-face--still"] : []),
  ...(thinker.value ? ["mb-face--builder"] : []),
  ...(resting.value && (mood.value === "idle" || mood.value === "asleep") ? ["mb-face--resting"] : []),
  ...(trick.value ? [`mb-face--trick-${trick.value}`] : [])
]);

// The face at `size` px: the Builder's is drawn smaller in the same box (a 120-unit view), to fit the hat. The moving
// parts are placed and moved in percent of the face's 100-unit square (`stage`); every drawing covers the face's own box
// from its own corner with the face's view, so each lands on whole pixels as the one drawing did, and the box containing
// the paint reaches whole pixels past it.
const frame = computed(() => {
  const [left, top, view] = thinker.value ? [10, 14, 120] : [0, 0, 100];
  const unit = props.size / view;
  const bleed = Math.ceil(BLEED * unit);
  const px = (value) => `${Math.round(value * 1000) / 1000}px`;
  return {
    face: { width: `${props.size}px`, height: `${props.size}px`, "--mb-face-size": `${props.size}px`, "--mb-face-x": px(-left * unit), "--mb-face-y": px(-top * unit) },
    box: { inset: `-${bleed}px` },
    stage: { left: px(bleed + left * unit), top: px(bleed + top * unit), width: px(100 * unit), height: px(100 * unit) },
    view: thinker.value ? "-10 -14 120 120" : "0 0 100 100"
  };
});

// An iris's parts in drawing order: while the sparkles twinkle, each sparkle is a layer of its own growing from its middle.
function irisRuns(pupil, shift) {
  if (mood.value !== "attention") return [{ parts: pupil }];
  return pupil.reduce((runs, part) => {
    if (part.shine) {
      const [x, y] = partCentre(part);
      runs.push({ shine: part, origin: `${n(x)}% ${n(y + shift)}%` });
    } else if (runs.at(-1)?.parts) {
      runs.at(-1).parts.push(part);
    } else {
      runs.push({ parts: [part] });
    }
    return runs;
  }, []);
}

const eyes = computed(() => EYE_X.map((x) => {
  const parts = eyeParts(x, shape.value.eyes);
  return {
    x,
    ...parts,
    over: thinker.value && x > 50 ? [...parts.over, ...builderLid(x)] : parts.over,
    runs: irisRuns(parts.pupil, (shape.value.eyeY || 46) - 46),
    clipId: `${uid}-eye-${x}`
  };
}));
// The clip of both irises, to both whites: every kind of eye has a white to clip to, or neither eye has.
const irisClip = computed(() => (eyes.value.every((eye) => eye.clip) ? `${uid}-irises` : null));
const hat = computed(() => {
  const [x, y, tilt] = shape.value.hat || [50, 16, 0];
  return `translate(${x} ${y}) rotate(${tilt})`;
});

const PAINTS = { white: () => ON_IDENTITY, ink: () => AVATAR_INK, bead: () => line.value, body: () => colors.value.primary, blush: () => AVATAR_BLUSH, tear: () => AVATAR_TEAR };
function paint(part) {
  const color = part.color || PAINTS[part.paint]();
  const opacity = part.opacity ?? (part.paint === "blush" ? 0.6 : undefined);
  return part.attrs.fill === "none" ? { stroke: color, opacity } : { fill: color, opacity };
}

// A part of the cloud: its colour, unless it keeps its own (a rainbow, the sun) or is ink (a mouth);
// weather lines are strokes.
function bodyPaint(part) {
  const color = part.color === "ink" ? line.value : part.color || colors.value.primary;
  return part.line ? { fill: "none", stroke: color, "stroke-linecap": "round", "stroke-linejoin": "round" } : { fill: color };
}

/** Parts of the drawing, each in its paint: an eye's (`paint`), the cloud's (`body`) or their own colours (`own`). */
const Parts = (drawn) => drawn.parts.map((part, index) => h(part.tag, {
  key: index,
  ...part.attrs,
  ...(drawn.body ? bodyPaint(part) : drawn.own ? {} : paint(part))
}));
Parts.props = { parts: { type: Array, required: true }, body: Boolean, own: Boolean };

// Idle glances (D-44, 2026-12-06): the gaze holds still between glances with nothing running, so the page draws no
// frames then (a running animation, even one only the compositor moves, has the browser draw every frame, still parts
// and all). An idle face looks around on its own rhythm, 11 to 17 seconds, out of step from bot to bot: a glance left,
// back, right, up to one side, back, down and back, each taking 4% of the rhythm. The Builder ponders every 8 seconds:
// gaze up to one side, turning slowly (12% of the rhythm) to the other and back. None with `still` or reduced motion,
// and none while the tab is hidden.
//
// Each glance is one animation the face starts on its irises' layer (Web Animations, transform only, 2026-12-07), held
// where it ends: no class, attribute or style changes, so the face isn't drawn again (a transition on each iris had the
// whole face drawn again for every glance), and both eyes' irises are one layer. What remains is Chrome's own: it works
// a new animation out on the main thread frame by frame until the compositor reports it started (three to six frames),
// and once more as it ends.
const rhythm = computed(() => {
  const key = String(props.bot.id ?? props.bot.name ?? "");
  const hash = [...key].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 9973, 7);
  return thinker.value ? { glances: PONDER, length: 8000, from: 0 } : { glances: LOOK_AROUND, length: (11 + (hash % 7)) * 1000, from: (hash % 13) * 1000 };
});
const glancing = computed(() => mood.value === "idle" && !props.still);
// The irises' layer as the page draws it, and per layer the animations the face started on it that may still hold it.
const pupils = new Set();
const started = new Map();
// Where the face's glances hold the irises, `to`, and where the last glance set out from; none while it doesn't glance.
let held = null;
const translate = ({ x, y }) => `translate(${x}%, ${y}%)`;

/** Where the irises are now: part way along a glance still moving, else where the last one went. */
function gazeNow() {
  const [pupil] = pupils;
  const moving = started.get(pupil)?.at(-1);
  if (!held || moving?.playState !== "running") return held?.to;
  const { progress } = moving.effect.getComputedTiming();
  const along = (axis) => Math.round((held.from[axis] + (held.to[axis] - held.from[axis]) * progress) * 1000) / 1000;
  return { x: along("x"), y: along("y") };
}
/**
 * Starts an animation on the irises' layer. One that takes no time is over at once; `alone`, it is all that holds them,
 * so nothing it replaces is left for a later frame. Otherwise the browser drops what a glance replaces as it ends.
 */
function play(pupil, keyframes, timing, alone = false) {
  const before = (started.get(pupil) || []).filter((animation) => animation.replaceState !== "removed");
  const animation = pupil.animate(keyframes, timing);
  if (!timing.duration) animation.finish();
  if (alone) for (const earlier of before) earlier.cancel();
  started.set(pupil, alone ? [animation] : [...before, animation]);
}
/** Under reduced motion the irises move at once, never gliding (plan.md's motion rules: a still mark for every effect). */
const glides = (ms) => (pageMatchesMedia("(prefers-reduced-motion: reduce)") ? 0 : ms);
/**
 * The irises glide from where they are (where the stylesheet holds an idle face's, if the face held none) to `to` in `ms`
 * (at once for 0, and under reduced motion) and hold there.
 */
function look(to, wanted) {
  const ms = glides(wanted);
  const from = (ms && (gazeNow() || rhythm.value.glances.at(-1))) || to;
  held = { from, to };
  for (const pupil of [...pupils]) {
    if (pupil.isConnected === false) {
      pupils.delete(pupil);
      started.delete(pupil);
    } else {
      play(pupil, [{ transform: translate(from) }, { transform: translate(to) }], { duration: ms, easing: "ease-in-out", fill: "forwards" }, !ms);
    }
  }
}
/** The face no longer glances: its irises glide from where they are to its state's own gaze (the stylesheet's), in 0.35 s. */
function letGo() {
  if (!held) return;
  const from = gazeNow();
  held = null;
  for (const pupil of pupils) play(pupil, [{ transform: translate(from), offset: 0 }], { duration: glides(350), easing: "ease" }, true);
}
/** The irises' layer, each time the page draws it: a new one takes the gaze the face holds, at once. */
function adoptPupil(pupil) {
  if (!pupil || pupils.has(pupil)) return;
  pupils.add(pupil);
  if (held) play(pupil, [{ transform: translate(held.to) }, { transform: translate(held.to) }], { duration: 0, fill: "forwards" }, true);
}

let glanceTimer = null;
let startedAt = 0;
function stopGlances() {
  clearTimeout(glanceTimer);
  glanceTimer = null;
}
/**
 * The glance under way or last made at this moment of the rhythm, and when the next one starts (ms from now). Moments are
 * whole milliseconds, so a clock standing on one (a test's, or a timer firing on time) never waits a fraction of one.
 */
function gazeAt(elapsed) {
  const { glances, length } = rhythm.value;
  const into = Math.round(elapsed) % length;
  const when = (glance) => Math.round(glance.at * length);
  const last = [...glances].reverse().find((glance) => when(glance) <= into) || glances.at(-1);
  const next = glances.find((glance) => when(glance) > into);
  return { last, wait: next ? when(next) - into : length - into + when(glances[0]), next: next || glances[0] };
}
function glance() {
  stopGlances();
  if (props.gaze || !glancing.value || resting.value || pageMatchesMedia("(prefers-reduced-motion: reduce)") || document.visibilityState === "hidden") return;
  const { wait, next } = gazeAt(Date.now() - startedAt);
  glanceTimer = setTimeout(() => {
    look(next, next.takes * rhythm.value.length);
    glance();
  }, wait);
}
/**
 * The gaze where the rhythm has it now, at once, and the glances on from there; a face given a gaze holds that one, at
 * once; a face that doesn't glance lets go.
 */
function resumeGlances() {
  if (typeof document === "undefined") return;
  if (!glancing.value) {
    stopGlances();
    letGo();
    return;
  }
  if (resting.value) return;
  if (props.gaze) {
    look({ x: props.gaze.x, y: props.gaze.y }, 0);
    return;
  }
  look(gazeAt(Date.now() - startedAt).last, 0);
  glance();
}
// A gaze given (the pointer, followed) holds the irises there, gliding briefly to each new one; none, the glances resume.
watch(() => props.gaze, (to) => {
  if (!startedAt || !glancing.value) return;
  if (!to) {
    resumeGlances();
    return;
  }
  stopGlances();
  look({ x: to.x, y: to.y }, 160);
});
watch([glancing, rhythm], () => {
  if (!startedAt) return;
  startedAt = Date.now() - rhythm.value.from;
  resumeGlances();
});

// Resting (above): a face that moves rests a minute after the tab's last input, or after it started, whichever is later.
let since = 0;
let restTimer = null;
/** Rests once a minute has passed since the last input, looking again `ms` from now. */
function restIn(ms) {
  clearTimeout(restTimer);
  restTimer = setTimeout(() => {
    const quiet = Date.now() - Math.max(tab.lastInput, since);
    if (quiet < REST_MS) {
      restIn(REST_MS - quiet);
      return;
    }
    restTimer = null;
    resting.value = true;
    stopGlances();
    // A face given a gaze keeps it (a sleeping Mercbot's room holds still, plan item 2): no glide home.
    const home = rhythm.value.glances.at(-1);
    if (glancing.value && !props.gaze) look(home, home.takes * rhythm.value.length);
  }, ms);
}
/**
 * An input in the tab: the rest is a minute off again, and a resting face glides to where its rhythm is and glances on,
 * unless it is given a gaze, which it keeps.
 */
function onInput() {
  if (!resting.value) return;
  resting.value = false;
  restIn(REST_MS);
  if (!glancing.value || props.gaze) return;
  const { last } = gazeAt(Date.now() - startedAt);
  look(last, last.takes * rhythm.value.length);
  glance();
}
/** Starts or stops following the tab's input as the face moves or holds still; a still face never rests. */
function moveOrHold() {
  followInput(face, !props.still);
  clearTimeout(restTimer);
  restTimer = null;
  resting.value = false;
  if (props.still) return;
  since = Date.now();
  restIn(REST_MS);
}
const face = { input: onInput, visibility: resumeGlances };
let shown = false;
watch(() => props.still, () => {
  if (shown) moveOrHold();
});

onMounted(() => {
  if (typeof document === "undefined") return;
  startedAt = Date.now() - rhythm.value.from;
  shown = true;
  joinTab(face, false);
  moveOrHold();
  document.documentElement.classList.toggle("mb-motion-paused", document.visibilityState === "hidden");
  resumeGlances();
});
onBeforeUnmount(() => {
  stopGlances();
  clearTimeout(restTimer);
  if (typeof document === "undefined") return;
  leaveTab(face);
});
</script>

<template>
  <span :class="classes" :style="frame.face" aria-hidden="true">
    <span class="mb-face__box" :style="frame.box">
      <span class="mb-face__stage" :style="frame.stage">
        <!-- A still face: one drawing, its eyes centred (the Builder's turned up to one side). -->
        <svg v-if="still" class="mb-face__layer" :viewBox="frame.view">
          <defs>
            <clipPath v-for="eye in eyes.filter((entry) => entry.clip)" :id="eye.clipId" :key="eye.clipId">
              <component :is="eye.clip.tag" v-bind="eye.clip.attrs" />
            </clipPath>
          </defs>
          <Parts :parts="shape.parts" body />
          <g :transform="eyeShift">
            <g v-for="eye in eyes" :key="eye.x">
              <Parts :parts="eye.under" />
              <g :clip-path="eye.clip ? `url(#${eye.clipId})` : undefined">
                <g :transform="thinker ? 'translate(-3 -3)' : undefined"><Parts :parts="eye.pupil" /></g>
              </g>
              <Parts :parts="eye.over" />
            </g>
            <path v-if="thinker" d="M54 25 Q64 18 74 23" fill="none" :stroke="line" stroke-width="5" stroke-linecap="round" />
          </g>
          <g v-if="thinker" :transform="hat"><Parts :parts="HAT" own /></g>
        </svg>
        <template v-else>
          <span class="mb-face__layer mb-face__body">
            <svg class="mb-face__layer" :viewBox="frame.view"><Parts :parts="shape.parts" body /></svg>
            <!-- Both eyes in one layer: their whites, both irises as one layer clipped to the whites, what lies over them. No
                 eye's lids or lashes reach the other eye, so the eyes look as they did each in its own layer. -->
            <span class="mb-face__layer mb-face__eye">
              <svg class="mb-face__layer" :viewBox="frame.view">
                <clipPath v-if="irisClip" :id="irisClip" clipPathUnits="objectBoundingBox">
                  <component :is="eye.clip.tag" v-for="eye in eyes" :key="eye.x" v-bind="eye.clip.attrs" :transform="`scale(0.01) ${eyeShift}`" />
                </clipPath>
                <g :transform="eyeShift"><Parts :parts="eyes.flatMap((eye) => eye.under)" /></g>
              </svg>
              <span class="mb-face__layer" :style="irisClip ? { clipPath: `url(#${irisClip})` } : undefined">
                <span :ref="adoptPupil" class="mb-face__layer mb-face__pupil">
                  <template v-for="eye in eyes" :key="eye.x">
                    <template v-for="(run, index) in eye.runs" :key="index">
                      <span v-if="run.shine" class="mb-face__layer mb-face__shine" :style="{ transformOrigin: run.origin }">
                        <svg class="mb-face__layer" :viewBox="frame.view"><g :transform="eyeShift"><Parts :parts="[run.shine]" /></g></svg>
                      </span>
                      <svg v-else class="mb-face__layer" :viewBox="frame.view"><g :transform="eyeShift"><Parts :parts="run.parts" /></g></svg>
                    </template>
                  </template>
                </span>
                <span v-if="lid && irisClip" class="mb-face__layer mb-face__lid" :class="`mb-face__lid--${lid}`">
                  <svg class="mb-face__layer" :viewBox="frame.view">
                    <g :transform="eyeShift">
                      <rect x="0" y="0" width="100" height="46" :fill="colors.primary" />
                      <path d="M0 46 H100" :stroke="line" stroke-width="3.5" />
                    </g>
                  </svg>
                </span>
              </span>
              <svg v-if="eyes.some((eye) => eye.over.length) && lid !== 'closed'" class="mb-face__layer" :viewBox="frame.view">
                <g :transform="eyeShift"><Parts :parts="eyes.flatMap((eye) => eye.over)" /></g>
              </svg>
            </span>
            <!-- Closed eyes (asleep, D-331): the lids down over the whites and a soft curve where each eye was. Each white is
                 covered in the cloud's colour a little past its edge too: the lids, clipped to the whites, left their
                 anti-aliased edges showing as thin rings. -->
            <svg v-if="lid === 'closed' && irisClip" class="mb-face__layer mb-face__shut" :viewBox="frame.view">
              <g :transform="eyeShift">
                <component :is="eye.clip.tag" v-for="eye in eyes" :key="`cover-${eye.x}`" v-bind="eye.clip.attrs" class="mb-face__shut-cover" :fill="colors.primary" :stroke="colors.primary" stroke-width="2.5" />
                <path v-for="eye in eyes" :key="eye.x" class="mb-face__shut-eye" :d="`M${eye.x - 10} 49 Q${eye.x} 58 ${eye.x + 10} 49`" fill="none" :stroke="line" stroke-width="4.5" stroke-linecap="round" />
              </g>
            </svg>
            <span class="mb-face__layer mb-face__happy">
              <svg class="mb-face__layer" :viewBox="frame.view">
                <g :transform="eyeShift">
                  <ellipse v-for="x in [25, 75]" :key="x" :cx="x" cy="61" rx="6.5" ry="3.6" :fill="AVATAR_BLUSH" opacity="0.55" />
                  <path d="M27 50 Q36 37 45 50 M55 50 Q64 37 73 50" fill="none" :stroke="line" stroke-width="5.5" stroke-linecap="round" />
                </g>
              </svg>
            </span>
            <!-- The Builder's raised brow, pondering; asleep, a calm face: both brows level. -->
            <svg v-if="thinker" class="mb-face__layer" :viewBox="frame.view">
              <g v-if="lid === 'closed'" :transform="eyeShift">
                <path v-for="eye in eyes" :key="eye.x" class="mb-face__brow-level" :d="`M${eye.x - 9} 27 Q${eye.x} 25 ${eye.x + 9} 27`" fill="none" :stroke="line" stroke-width="5" stroke-linecap="round" />
              </g>
              <path v-else :transform="eyeShift" d="M54 25 Q64 18 74 23" fill="none" :stroke="line" stroke-width="5" stroke-linecap="round" />
            </svg>
          </span>
          <svg v-if="thinker" class="mb-face__layer" :viewBox="frame.view"><g :transform="hat"><Parts :parts="HAT" own /></g></svg>
          <span v-if="mood === 'asleep'" class="mb-face__layer mb-face__zz">
            <svg class="mb-face__layer" :viewBox="frame.view"><text x="80" y="18" :fill="colors.primary">z</text></svg>
          </span>
        </template>
      </span>
    </span>
  </span>
</template>

<style scoped>
.mb-face {
  position: relative;
  display: inline-block;
  flex: none;
}

/* The face's paint stays in its box: nothing moving in it ever repaints the page around it. */
.mb-face__box {
  position: absolute;
  contain: strict;
}

.mb-face__stage {
  position: absolute;
}

.mb-face__layer {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
}

svg.mb-face__layer {
  inset: auto;
  top: var(--mb-face-y);
  left: var(--mb-face-x);
  width: var(--mb-face-size);
  height: var(--mb-face-size);
}

/* The irises move, each its own layer, in percent of the face (one percent is one of its units); the whites of the
   eyes, lids and lashes never move within the cloud. */
.mb-face__pupil {
  transition: transform 0.35s ease;
  will-change: transform;
}

.mb-face__eye,
.mb-face__happy {
  transition: opacity 0.25s ease;
}

.mb-face__happy {
  opacity: 0;
}

/* Mercbot's lids (amazing mode): out of sight above the eyes, sliding down to half or to a sly narrow look and back. */
.mb-face__lid {
  transform: translateY(-17%);
  transition: transform 0.16s ease-out;
  will-change: transform;
}

.mb-face__lid--half {
  transform: translateY(-1%);
}

.mb-face__lid--narrow {
  transform: translateY(-6%);
}

/* Closed, while he sleeps (D-331): down past the whites, so only the closed eyes' curves show. */
.mb-face__lid--closed {
  transform: translateY(16%);
}

/* Idle: now and then a glance left, right, up or down, with pauses in between; the Builder ponders, gaze up to one side,
   turning slowly to the other. Each glance is an animation the face starts on its irises (`look`); the Builder's gaze
   rests up to one side. */
.mb-face--builder.mb-face--idle .mb-face__pupil {
  transform: translate(-3%, -3%);
}

/* Hover and settled: looking at you. */
.mb-face--hover .mb-face__pupil,
.mb-face--settled .mb-face__pupil {
  transform: translate(0, 0.5%);
}

/* Attention: the sparkles twinkle, each growing from its own middle. */
.mb-face--attention .mb-face__shine {
  animation: mb-twinkle 1.4s ease-in-out infinite;
  will-change: transform;
}

/* Thinking: looking up, wondering from side to side. */
.mb-face--thinking .mb-face__pupil {
  transform: translate(-2.5%, -3%);
  animation: mb-wonder 2.6s ease-in-out infinite;
}

/* Working: glancing left and right. */
.mb-face--working .mb-face__pupil {
  animation: mb-glance 1.4s ease-in-out infinite;
}

/* Concentrating: looking down at the work. */
.mb-face--concentrating .mb-face__pupil {
  transform: translate(0, 3%);
}

/* Happy: ^ ^ eyes and rosy cheeks, held while happy. */
.mb-face--happy .mb-face__eye {
  opacity: 0;
}

.mb-face--happy .mb-face__happy {
  opacity: 1;
}

/* Asleep: the cloud dimmed, eyes looking down, a small "z". */
.mb-face--asleep .mb-face__body {
  opacity: 0.55;
}

.mb-face--asleep .mb-face__pupil {
  transform: translate(0, 3%);
}

.mb-face__zz {
  animation: mb-float 2.4s ease-in-out infinite;
}

/* Resting, while nobody uses the tab: the "z" holds still, as with less motion. */
.mb-face--resting .mb-face__zz {
  animation: none;
}

.mb-face__zz text {
  font: 700 26px var(--v-font-body);
}

/* Tricks while thinking (D-228): the whole face moves, transforms only, so nothing around it shifts. */
.mb-face--trick-backflip { animation: mb-trick-backflip 1s cubic-bezier(0.3, 0, 0.2, 1); }
.mb-face--trick-spin { animation: mb-trick-spin 0.8s cubic-bezier(0.4, 0, 0.2, 1); }
.mb-face--trick-bounce { animation: mb-trick-bounce 0.9s ease-out; }
.mb-face--trick-wobble { animation: mb-trick-wobble 0.8s ease-in-out; }
.mb-face--trick-twirl { animation: mb-trick-twirl 0.9s cubic-bezier(0.4, 0, 0.2, 1); }
.mb-face--trick-hop { animation: mb-trick-hop 0.6s ease-out; }

@keyframes mb-trick-backflip {
  0% { transform: perspective(90px) translateY(0) rotateX(0); }
  20% { transform: perspective(90px) translateY(-28%) rotateX(0); }
  75% { transform: perspective(90px) translateY(-28%) rotateX(360deg); }
  100% { transform: perspective(90px) translateY(0) rotateX(360deg); }
}

@keyframes mb-trick-spin {
  from { transform: rotate(0); }
  to { transform: rotate(360deg); }
}

@keyframes mb-trick-bounce {
  0%, 100% { transform: translateY(0); }
  25% { transform: translateY(-24%); }
  50% { transform: translateY(0); }
  70% { transform: translateY(-11%); }
  85% { transform: translateY(0); }
}

@keyframes mb-trick-wobble {
  0%, 100% { transform: rotate(0); }
  20% { transform: rotate(-14deg); }
  40% { transform: rotate(12deg); }
  60% { transform: rotate(-8deg); }
  80% { transform: rotate(5deg); }
}

@keyframes mb-trick-twirl {
  from { transform: perspective(90px) rotateY(0); }
  to { transform: perspective(90px) rotateY(360deg); }
}

@keyframes mb-trick-hop {
  0%, 100% { transform: translateY(0) rotate(0); }
  40% { transform: translateY(-26%) rotate(-8deg); }
  70% { transform: translateY(-6%) rotate(4deg); }
}

@keyframes mb-wonder {
  0%, 100% { transform: translate(-2.5%, -3%); }
  50% { transform: translate(2.5%, -3.5%); }
}

@keyframes mb-glance {
  0%, 100% { transform: translate(-3%, 0); }
  50% { transform: translate(3%, 0); }
}

@keyframes mb-twinkle {
  0%, 100% { transform: scale(1); }
  50% { transform: scale(1.35); }
}

@keyframes mb-float {
  0%, 100% { transform: translateY(0); opacity: 0.5; }
  50% { transform: translateY(-6%); opacity: 1; }
}

@media (prefers-reduced-motion: reduce) {
  .mb-face *,
  .mb-face {
    animation: none !important;
  }

  /* The lids close and open at once (asleep, a half-blink), never sliding. */
  .mb-face__lid {
    transition: none;
  }
}
</style>
