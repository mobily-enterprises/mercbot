<script setup>
import { computed, ref } from "vue";
import { getNativeSource } from "@jskit-ai/uploads-runtime/client";
import { pageMatchesMedia } from "@/browser.js";
import { fileUrl, formatSize } from "@/components/mercbot/filesApi.js";
import UploadCard from "./UploadCard.vue";
import AppPictureFailed from "./AppPictureFailed.vue";
import MercbotPill from "@/components/mercbot/MercbotPill.vue";
import MercbotCameraDialog from "@/components/mercbot/MercbotCameraDialog.vue";

// A record's file or picture field in a form (D-130): what it holds now (a picture as a thumbnail, a file as a link with
// its name and size), taken away with Remove, and a new one to choose. A chosen file shows as a card (UploadCard.vue)
// with how much has gone up, Cancel, and why it didn't with Try again (the person, 28 Nov). The file itself lives in the
// home's Database files, at the record's own place.
const props = defineProps({
  field: { type: Object, required: true },
  // The stored value ({ path, name, size, type }), or null.
  current: { type: Object, default: null },
  // The file chosen to replace it: waiting for its record's save, going up, or one that didn't.
  chosen: { type: Object, default: null },
  // The field's own problem (it's required), shown under it.
  errorMessages: { type: String, default: "" },
  // Its file is going up or being taken away: the card shows how much has gone, with Cancel.
  busy: { type: Boolean, default: false },
  // How much of it has gone up, in percent, while it does; null before the browser has said.
  progress: { type: Number, default: null },
  // Why its file didn't go up, or "": the card says so, with Try again.
  problem: { type: String, default: "" },
  // Another field's file is going up: this one takes nothing meanwhile.
  disabled: { type: Boolean, default: false },
  // In an app's own form (AppForm), drawn in the app's Material 3 rather than Mercbot's look.
  inApp: { type: Boolean, default: false }
});
const emit = defineEmits(["update:current", "update:chosen", "cancel", "retry"]);
const picture = computed(() => props.field.type === "image");
const href = computed(() => (props.current?.path ? fileUrl(null, props.current.path, { download: !picture.value, chat: null }) : ""));
// The stored picture that couldn't load (`pictureFailed`, by its path) says so in its 72px box (AppPictureFailed).
const failedPath = ref("");
const pictureFailed = () => (failedPath.value = props.current?.path || "");
const pictureGone = computed(() => Boolean(props.current?.path) && failedPath.value === props.current.path);
const label = computed(() => props.field.label + (props.field.options?.required ? " *" : ""));
// In an app's own form (`inApp`) Choose is Material 3's tonal button, as the app's parts are; in My data's record
// dialog, around the apps, Mercbot's pill (docs/ui-style.md, section 6).
const chooser = ref(null);
// A picture field on a phone or tablet also takes a photo with the camera (D-140), inside the page (D-230): the phone's
// own camera app took the page to the background, where Android may close it, and the photo and the form were lost.
const touch = pageMatchesMedia("(pointer: coarse)");
const photographing = ref(false);
const photoTaken = (file) => emit("update:chosen", file);
const PICTURE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
// Inside a phone app the phone's own sources choose the file (JSKIT's uploads.nativeSource: the camera, the photo
// picker, the document scanner and the files picker, as the app installed them), handing a File to the same upload as
// one chosen on the web. On the web there are none, and the page's own chooser and camera stay.
const native = getNativeSource();
const hasSource = (source) => native.available && native.sources.includes(source);
const nativeProblem = ref("");
async function fromPhone(source) {
  nativeProblem.value = "";
  try {
    const [file] = await native.pick(source, { accept: picture.value ? PICTURE_TYPES : undefined, multiple: false });
    if (file) emit("update:chosen", file);
  } catch (error) {
    nativeProblem.value = error?.message || "That didn't work. Try again.";
  }
}
const choose = () => {
  const source = picture.value ? "photos" : "files";
  if (hasSource(source)) fromPhone(source);
  else chooser.value?.click();
};
const takePhoto = () => (hasSource("camera") ? fromPhone("camera") : (photographing.value = true));
const canPhotograph = computed(() => picture.value && (hasSource("camera") || touch));
const canScan = computed(() => !picture.value && hasSource("scan"));
const picked = (event) => {
  const file = event.target.files?.[0] || null;
  event.target.value = "";
  if (file) emit("update:chosen", file);
};
</script>

<template>
  <div class="record-file mb-4">
    <div class="record-file__label mb-text-12">{{ label }}</div>
    <UploadCard
      v-if="chosen"
      :name="chosen.name"
      :size="chosen.size ?? null"
      :going="busy"
      :percent="progress"
      :problem="problem"
      :picture="picture"
      @cancel="emit('cancel')"
      @retry="emit('retry')"
      @remove="emit('update:chosen', null)"
    />
    <div v-else-if="current" class="d-flex align-center ga-3">
      <AppPictureFailed v-if="picture && pictureGone" :name="current.name" :size="72" rounded="lg" />
      <v-img v-else-if="picture" :src="href" :alt="current.name" width="72" height="72" cover rounded="lg" class="flex-grow-0 bg-surface-container-low" @error="pictureFailed" />
      <v-icon v-else icon="$attachFile" color="on-surface-variant" />
      <div class="flex-grow-1 mb-text-13 text-truncate">
        <a :href="href" target="_blank" rel="noopener">{{ current.name }}</a>
        <div class="mb-text-12 text-on-surface-variant">{{ formatSize(current.size) }}</div>
      </div>
      <v-btn variant="text" size="small" :disabled="busy || disabled" :aria-label="`Replace ${current.name}`" @click="choose">Replace</v-btn>
      <v-btn variant="text" size="small" :disabled="busy || disabled" :aria-label="`Remove ${current.name}`" @click="emit('update:current', null)">Remove</v-btn>
    </div>
    <div v-if="!chosen && !current" class="d-flex flex-wrap ga-2">
      <v-btn v-if="inApp" variant="tonal" :prepend-icon="picture ? '$image' : '$attachFile'" :disabled="busy || disabled" @click="choose">
        {{ picture ? "Choose a picture" : "Choose a file" }}
      </v-btn>
      <MercbotPill v-else :disabled="busy || disabled" @click="choose">
        <v-icon :icon="picture ? '$image' : '$attachFile'" size="16" aria-hidden="true" />{{ picture ? "Choose a picture" : "Choose a file" }}
      </MercbotPill>
      <v-btn v-if="canPhotograph" variant="text" prepend-icon="$photoCameraFilled" :disabled="busy || disabled" @click="takePhoto">Take a photo</v-btn>
      <v-btn v-if="canScan" variant="text" prepend-icon="$article" :disabled="busy || disabled" @click="fromPhone('scan')">Scan a document</v-btn>
    </div>
    <div v-if="errorMessages" class="record-file__problem mb-text-12 text-error" role="alert">{{ errorMessages }}</div>
    <div v-if="nativeProblem" class="record-file__problem mb-text-12 text-error" role="alert">{{ nativeProblem }}</div>
    <!-- eslint-disable-next-line vue/no-restricted-syntax -- a file picker: the browser's own chooser, opened by the field's buttons -->
    <input
      ref="chooser"
      type="file"
      :accept="picture ? 'image/png,image/jpeg,image/gif,image/webp' : undefined"
      :aria-label="`Choose ${field.label.toLowerCase()}`"
      class="d-none"
      @change="picked"
    >
    <MercbotCameraDialog v-if="picture && touch" v-model="photographing" @photo="photoTaken" />
  </div>
</template>

<style scoped>
.record-file__label {
  margin-bottom: 6px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.record-file__problem {
  margin-top: 4px;
}
</style>
