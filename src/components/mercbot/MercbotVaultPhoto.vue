<script setup>
import { nextTick, onBeforeUnmount, ref } from "vue";
import { accountApi, refusedWork, saidByServer } from "./accountApi.js";
import { photoFrom, photoFromFile } from "./vaultPhoto.js";
import MercbotPill from "./MercbotPill.vue";

// Scan with camera and Upload a photo, on the Vault's contact form: the images AI reads the
// contact details in a photo of a business card, a letter or another document (packages/account
// vaultPhoto.js), and they fill the form for the person to check before saving. The camera is on
// only while its view shows, and Mercbot keeps the photo nowhere. Cards are never read from a photo:
// their numbers never go to an AI. One photo is read at a time: while it's read, Scan with camera and Upload a photo say
// they're unavailable but keep the keyboard's focus.
const emit = defineEmits(["read"]);

const camera = ref(false);
const reading = ref(false);
const error = ref("");
const video = ref(null);
const picker = ref(null);
let stream = null;

function stopCamera() {
  for (const track of stream?.getTracks() || []) track.stop();
  stream = null;
  camera.value = false;
}
onBeforeUnmount(stopCamera);

async function startCamera() {
  if (reading.value) return;
  error.value = "";
  if (!navigator.mediaDevices?.getUserMedia) {
    error.value = "This browser can't use a camera here. Upload a photo instead.";
    return;
  }
  // The view shows at once, so Cancel works while the browser asks. A camera that starts after
  // Cancel or after the form closed, or beside one already showing, is turned off at once.
  camera.value = true;
  try {
    const started = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
    if (!camera.value || stream) {
      for (const track of started.getTracks()) track.stop();
      return;
    }
    stream = started;
    await nextTick();
    video.value.srcObject = stream;
  } catch (failure) {
    stopCamera();
    error.value = failure?.name === "NotAllowedError"
      ? "Mercbot isn't allowed to use your camera. Allow it in your browser, or upload a photo instead."
      : "Your camera couldn't be started. Upload a photo instead.";
  }
}

async function read(photo) {
  reading.value = true;
  try {
    const { fields } = await accountApi.readVaultPhoto(photo);
    emit("read", fields);
  } catch (failure) {
    refusedWork(failure);
    error.value = saidByServer(failure, "That photo couldn't be read. Type the details in instead.");
  } finally {
    reading.value = false;
  }
}

async function takePhoto() {
  const frame = video.value;
  if (!frame?.videoWidth) {
    error.value = "The camera isn't showing anything yet. Try again in a moment.";
    return;
  }
  error.value = "";
  let photo;
  try {
    photo = await photoFrom(frame, frame.videoWidth, frame.videoHeight);
  } catch {
    error.value = "That photo couldn't be taken. Try again, or upload a photo instead.";
    stopCamera();
    return;
  }
  stopCamera();
  await read(photo);
}

function pick() {
  if (!reading.value) picker.value.click();
}

async function chooseFile(event) {
  const [file] = event.target.files || [];
  event.target.value = "";
  if (!file || reading.value) return;
  error.value = "";
  let photo;
  try {
    photo = await photoFromFile(file);
  } catch {
    error.value = "That photo couldn't be opened. Choose a JPEG, PNG or WebP picture.";
    return;
  }
  await read(photo);
}
</script>

<template>
  <div class="mb-photo">
    <!-- The camera's view with its Cancel and Take photo, a group a screen reader names "Camera". -->
    <div v-if="camera" class="mb-photo__camera" role="group" aria-label="Camera">
      <video ref="video" class="mb-photo__video" autoplay playsinline muted aria-label="Camera view" />
      <div class="mb-photo__actions">
        <MercbotPill @click="stopCamera">Cancel</MercbotPill>
        <MercbotPill tone="dark" @click="takePhoto"><v-icon icon="$photoCameraFilled" size="14" /> Take photo</MercbotPill>
      </div>
    </div>
    <div v-else class="mb-photo__pair">
      <MercbotPill :aria-disabled="reading ? 'true' : undefined" @click="startCamera">
        <v-icon icon="$photoCameraFilled" size="14" /> Scan with camera
      </MercbotPill>
      <MercbotPill :aria-disabled="reading ? 'true' : undefined" @click="pick"><v-icon icon="$image" size="14" /> Upload a photo</MercbotPill>
      <!-- eslint-disable-next-line vue/no-restricted-syntax -- a file picker: the browser's own chooser, opened by Choose a photo -->
      <input ref="picker" type="file" accept="image/*" class="mb-photo__picker" aria-label="Photo to read" @change="chooseFile">
    </div>
    <p v-if="reading" class="mb-photo__note" role="status">Reading the photo…</p>
    <p v-else-if="error" class="mb-photo__error" role="alert">{{ error }}</p>
    <p v-else class="mb-photo__note">A photo of a business card, a letter or another document. The pictures AI reads it; Mercbot doesn't keep the photo.</p>
  </div>
</template>

<style scoped>
.mb-photo {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.mb-photo__pair,
.mb-photo__actions {
  display: flex;
  gap: 10px;
}

.mb-photo__actions {
  justify-content: flex-end;
}

.mb-photo__camera {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.mb-photo__video {
  width: 100%;
  max-height: 260px;
  border-radius: 8px;
  background: rgb(var(--v-theme-surface-container-high));
  object-fit: contain;
}

.mb-photo__picker {
  display: none;
}

.mb-photo__note,
.mb-photo__error {
  margin: 0;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-photo__error {
  color: rgb(var(--v-theme-error));
}
</style>
