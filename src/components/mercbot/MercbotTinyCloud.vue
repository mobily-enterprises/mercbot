<script setup>
import { computed } from "vue";
import { useTheme } from "vuetify";
import { ONBOARDING_BLACK } from "@/theme/palettes.js";
import { isBlack } from "./accent.js";
import { TINY_CLOUD_VIEWBOX, tinyCloudParts } from "./tinyCloud.js";

// A tiny bot (D-229): a small cloud with two big manga eyes, for a mark too small for a bot's own face, such as the
// "seen" mark on a message, and the intro's bots (tinyCloud.js). Named by `label`, else decorative. A black cloud is
// Mercbot's black in the light theme (with white lashes) and the dark theme's light ink in the dark, as bots' faces are.
const props = defineProps({
  color: { type: String, default: undefined },
  size: { type: Number, default: 16 },
  label: { type: String, default: "" }
});

const theme = useTheme();
const fill = computed(() => {
  if (!props.color || !isBlack(props.color)) return props.color;
  return theme.current.value.dark ? theme.current.value.colors["inverse-surface"] : ONBOARDING_BLACK;
});
const parts = computed(() => tinyCloudParts(fill.value));
</script>

<template>
  <svg
    class="mb-tiny-cloud"
    :width="size"
    :height="size"
    :viewBox="TINY_CLOUD_VIEWBOX"
    :role="label ? 'img' : undefined"
    :aria-label="label || undefined"
    :aria-hidden="label ? undefined : 'true'"
  >
    <component :is="part.tag" v-for="(part, index) in parts" :key="index" v-bind="part.attrs" />
  </svg>
</template>

<style scoped>
.mb-tiny-cloud {
  display: block;
  flex: none;
  overflow: visible;
}
</style>
