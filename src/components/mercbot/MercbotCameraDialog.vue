<script setup>
import { watch } from "vue";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotIconButton from "./MercbotIconButton.vue";
import MercbotPill from "./MercbotPill.vue";
import { useCamera } from "./useCamera.js";

// Take a photo (D-230): the camera's view inside Mercbot, so the page never goes behind the phone's camera app, where
// Android may close it and the photo is lost. Take photo gives the photo (`photo`, a JPEG File) and closes; Cancel and
// the close turn the camera off. Full screen on a phone, as the shared frame is. A camera that didn't start says why,
// with Try again beside it; Switch camera wears the camera-switch icon, not the circling arrow that reads as "try again".
const open = defineModel({ type: Boolean, default: false });
const emit = defineEmits(["photo"]);
const camera = useCamera();
const { video } = camera;

watch(open, (shown) => (shown ? camera.open() : camera.close()), { immediate: true });
const retry = () => camera.open();
// Material Symbols' "cameraswitch": a camera between two turning arrows.
const SWITCH_ICON = "svg:M16 7h-1l-1-1h-4L9 7H8c-1.1 0-2 .9-2 2v6c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V9c0-1.1-.9-2-2-2zm-4 7c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zM8.57.51l4.48 4.48V2.04c4.72.45 8.48 4.23 8.94 8.95h2C23.34 3.02 15.49-1.59 8.57.51zm2.38 21.45c-4.72-.45-8.48-4.23-8.95-8.95H0c.66 7.97 8.51 12.58 15.43 10.48l-4.48-4.48v2.95z";

async function takePhoto() {
  const photo = await camera.take();
  if (!photo) return;
  open.value = false;
  emit("photo", photo);
}
</script>

<template>
  <MercbotDialogFrame :open="open" title="Take a photo" @close="open = false">
    <div class="mb-camera">
      <video ref="video" class="mb-camera__view" autoplay playsinline muted aria-label="Camera view" />
      <div v-if="camera.problem.value" class="mb-camera__trouble">
        <p class="mb-camera__problem" role="alert">{{ camera.problem.value }}</p>
        <MercbotPill v-if="camera.failed.value" @click="retry">Try again</MercbotPill>
      </div>
    </div>
    <template #actions>
      <MercbotIconButton :icon="SWITCH_ICON" label="Switch camera" tone="bare" size="small" :icon-size="18" @click="camera.flip()" />
      <span class="mb-camera__gap" />
      <MercbotPill @click="open = false">Cancel</MercbotPill>
      <MercbotPill tone="dark" :aria-disabled="camera.ready.value ? undefined : 'true'" @click="takePhoto">Take photo</MercbotPill>
    </template>
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-camera {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* The view keeps the camera's shape, as large as the dialog lets it be. */
.mb-camera__view {
  width: 100%;
  min-height: 240px;
  max-height: 70vh;
  border-radius: 8px;
  background: rgb(var(--v-theme-surface-container-high));
  object-fit: contain;
}

/* Why the camera didn't start, with Try again beside it. */
.mb-camera__trouble {
  display: flex;
  align-items: center;
  gap: 12px;
}

.mb-camera__problem {
  flex: 1;
  margin: 0;
  font-size: 12px;
  line-height: 16px;
  color: rgb(var(--v-theme-error));
}

.mb-camera__gap {
  flex: 1;
}
</style>
