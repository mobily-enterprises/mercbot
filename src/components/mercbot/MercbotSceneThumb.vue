<script setup>
import { computed, useId } from "vue";
import { ROOM_SCENES } from "@/theme/palettes.js";
import { sceneOf } from "./roomScenes.js";

// A room's place in small (amazing mode, D-322): the scene its name suggests (roomScenes.js), as the room above the chat
// draws it, in one still picture for the room picker. Nothing moves. A quiet corner (two people's chat) is its own
// scene whatever its name, so it's named by `scene` ("quiet"), which takes the place of the one the title suggests.
const props = defineProps({
  title: { type: String, default: "" },
  scene: { type: String, default: "" }
});
const uid = useId().replace(/[^\w-]/gu, "");
const scene = computed(() => (ROOM_SCENES[props.scene] ? props.scene : sceneOf(props.title)));
const c = computed(() => ROOM_SCENES[scene.value]);
const TOWERS = Object.freeze([[4, 34], [22, 48], [40, 28], [58, 54], [78, 38], [96, 46]]);
</script>

<template>
  <svg class="mb-scene-thumb" viewBox="0 0 120 72" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <template v-if="scene === 'neon'">
      <defs>
        <linearGradient :id="`${uid}-sky`" x1="0" y1="0" x2="0" y2="1"><stop offset="0" :stop-color="c.skyFrom" /><stop offset="1" :stop-color="c.skyTo" /></linearGradient>
      </defs>
      <rect width="120" height="72" :fill="`url(#${uid}-sky)`" />
      <g v-for="[x, h] in TOWERS" :key="x">
        <rect :x="x" :y="62 - h" width="16" :height="h" :fill="c.towers" />
        <rect v-for="row in Math.floor(h / 10)" :key="row" :x="x + 4 + (row % 2) * 5" :y="62 - h + row * 10 - 5" width="3" height="4" :fill="row % 3 ? c.cyan : c.pink" />
      </g>
      <rect y="62" width="120" height="10" :fill="c.floor" />
      <path d="M0 66 H120" :stroke="c.pink" stroke-opacity="0.5" />
    </template>
    <template v-else-if="scene === 'kitchen'">
      <rect width="120" height="72" :fill="c.wall" />
      <rect y="30" width="120" height="22" :fill="c.tiles" />
      <rect x="76" y="6" width="34" height="22" rx="2" :fill="c.sky" stroke="white" stroke-width="2" />
      <circle cx="102" cy="13" r="4" :fill="c.sun" />
      <rect y="52" width="120" height="20" :fill="c.counter" />
      <rect y="50" width="120" height="4" :fill="c.top" />
      <rect x="20" y="40" width="20" height="10" rx="2" :fill="c.pot" />
    </template>
    <template v-else-if="scene === 'garden'">
      <rect width="120" height="72" :fill="c.skyFrom" />
      <circle cx="98" cy="16" r="8" :fill="c.sun" />
      <ellipse cx="34" cy="70" rx="60" ry="22" :fill="c.hillFar" />
      <ellipse cx="90" cy="74" rx="60" ry="20" :fill="c.hill" />
      <g v-for="x in [14, 34, 56, 78, 100]" :key="x">
        <path :d="`M${x} 66 V56`" :stroke="c.stem" stroke-width="2" />
        <circle :cx="x" :cy="55" r="3.5" :fill="x % 4 ? c.petal : c.petalAlt" />
      </g>
    </template>
    <template v-else-if="scene === 'home'">
      <rect width="120" height="72" :fill="c.wall" />
      <rect v-for="index in 8" :key="index" :x="index * 15 - 10" width="7" height="58" :fill="c.stripe" />
      <rect x="10" y="10" width="28" height="22" rx="2" :fill="c.window" :stroke="c.frame" stroke-width="2.5" />
      <rect y="58" width="120" height="14" :fill="c.floor" />
      <rect x="56" y="38" width="48" height="14" rx="5" :fill="c.sofaDark" />
      <rect x="60" y="45" width="40" height="12" rx="4" :fill="c.sofa" />
    </template>
    <template v-else-if="scene === 'quiet'">
      <rect width="120" height="72" :fill="c.wall" />
      <rect y="58" width="120" height="14" :fill="c.floor" />
      <rect v-for="x in [18, 50]" :key="x" :x="x" y="38" width="26" height="20" rx="6" :fill="c.chair" />
      <rect x="86" y="10" width="26" height="48" rx="1" :fill="c.door" />
      <rect x="91" y="16" width="16" height="14" rx="2" :fill="c.glass" />
      <circle cx="99" cy="25" r="5" :fill="c.waiting" fill-opacity="0.7" />
      <circle cx="108" cy="36" r="1.6" :fill="c.knob" />
      <path d="M8 58 C6 48 2 44 0 40 C6 42 8 50 8 58 C9 48 12 42 16 40 C14 48 10 52 8 58" :fill="c.leaf" />
    </template>
    <template v-else>
      <rect width="120" height="72" :fill="c.wall" />
      <rect x="12" y="8" width="40" height="26" rx="3" :fill="c.window" :stroke="c.frame" stroke-width="2.5" />
      <rect x="68" y="22" width="40" height="3" :fill="c.shelf" />
      <rect v-for="(book, index) in c.book" :key="index" :x="72 + index * 7" :y="22 - 10 - (index % 2) * 3" width="5" :height="10 + (index % 2) * 3" :fill="book" />
      <rect y="58" width="120" height="14" :fill="c.floor" />
      <rect x="74" y="40" width="26" height="16" rx="2" :fill="c.screen" />
    </template>
  </svg>
</template>

<style scoped>
.mb-scene-thumb {
  display: block;
  width: 100%;
  height: auto;
  aspect-ratio: 120 / 72;
  border-radius: 14px;
}
</style>
