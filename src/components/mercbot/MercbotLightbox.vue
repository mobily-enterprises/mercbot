<script setup>
import { ref } from "vue";
import { useEscapeToClose } from "./useEscapeToClose.js";
import { useViewerFocus } from "./useViewerFocus.js";
import MercbotIconButton from "./MercbotIconButton.vue";

// A screenshot shown large: caption below, download and close at the top right.
const props = defineProps({
  src: { type: String, required: true },
  caption: { type: String, default: "" },
  fileName: { type: String, default: "screenshot.jpg" }
});
const emit = defineEmits(["close"]);

const root = ref(null);
useEscapeToClose(() => emit("close"));
useViewerFocus(root);
</script>

<template>
  <v-theme-provider ref="root" theme="dark" with-background class="mb-lightbox" role="dialog" aria-modal="true" aria-label="Screenshot" @click.self="emit('close')">
    <div class="mb-lightbox__buttons">
      <MercbotIconButton icon="$download" label="Download" tone="secondary" size="small" :icon-size="18" :href="props.src" :download="fileName" />
      <MercbotIconButton icon="$close" label="Close" tone="secondary" size="small" :icon-size="18" @click="emit('close')" />
    </div>
    <figure class="mb-lightbox__figure">
      <img :src="src" :alt="caption">
      <figcaption v-if="caption">{{ caption }}</figcaption>
    </figure>
  </v-theme-provider>
</template>

<style scoped>
.mb-lightbox {
  position: fixed;
  inset: 0;
  z-index: 2500;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 64px 48px 48px;
  background: rgba(var(--v-theme-scrim), 0.85);
}

.mb-lightbox__buttons {
  position: absolute;
  top: 16px;
  right: 16px;
  display: flex;
  gap: 8px;
}

.mb-lightbox__figure {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  max-width: 100%;
  max-height: 100%;
  margin: 0;
}

.mb-lightbox__figure img {
  max-width: 100%;
  max-height: calc(100vh - 160px);
  border-radius: 8px;
}

.mb-lightbox__figure figcaption {
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
