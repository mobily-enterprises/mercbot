<script setup>
import { computed, ref } from "vue";
import { useTheme } from "vuetify";
import { fileUrl } from "@/components/mercbot/filesApi.js";
import { appGlyph } from "./appGlyph.js";
import { resolveBotColor } from "@/components/mercbot/accent.js";

// An app's, a view's or a template's tile (D-141): a bot's picture of its own when it has one, else its set picture
// drawn white on its colour. A picture of its own that couldn't load (`pictureFailed`) gives way to the set picture.
// A black (Ink) tile is drawn as a black bot is (docs/ui-style.md, section 11): the scheme's inverse surface, near-white
// in dark, with its picture in inverse-on-surface, so it never sinks into a dark page.
const props = defineProps({
  icon: { type: String, required: true },
  color: { type: String, required: true },
  picture: { type: String, default: null },
  size: { type: Number, required: true }
});
const failed = ref(false);
const pictureFailed = () => (failed.value = true);
const theme = useTheme();
const fill = computed(() => resolveBotColor(props.color, theme.current.value.colors));
const src = computed(() => (props.picture && !failed.value ? fileUrl(null, props.picture, { download: false, chat: null }) : ""));
</script>

<template>
  <v-avatar :color="fill.primary" :size="size" :rounded="size < 32 ? 'md' : 'lg'">
    <v-img v-if="src" :src="src" alt="" cover @error="pictureFailed" />
    <v-icon v-else :icon="appGlyph(icon)" :color="fill.onPrimary" :size="Math.round(size * 0.6)" />
  </v-avatar>
</template>
