<script setup>
import { computed, ref } from "vue";
import { getNativeSource } from "@jskit-ai/uploads-runtime/client";
import { FILES_MAX, isMultiple } from "@local/apps/shared";
import { pageMatchesMedia } from "@/browser.js";
import { fileUrl, formatSize } from "@/components/mercbot/filesApi.js";
import UploadCard from "./UploadCard.vue";
import AppPictureFailed from "./AppPictureFailed.vue";
import MercbotPill from "@/components/mercbot/MercbotPill.vue";
import MercbotCameraDialog from "@/components/mercbot/MercbotCameraDialog.vue";

// A record's file or picture field in a form (D-130): what it holds now (a picture as a thumbnail, a file as a link with
// its name and size), taken away with Remove, and a new one to choose. A chosen file shows as a card (UploadCard.vue)
// with how much has gone up, Cancel, and why it didn't with Try again (the person, 28 Nov). The file itself lives in the
// home's Database files, at the record's own place. A field holding several (D-334) lists its files, each with Remove,
// and adds more, several chosen at once, up to FILES_MAX: the chosen ones go up one after another, the first going now.
const props = defineProps({
  field: { type: Object, required: true },
  // The stored value ({ path, name, size, type }), or null; for a field holding several, the list of them.
  current: { type: [Object, Array], default: null },
  // The file chosen to replace it: waiting for its record's save, going up, or one that didn't; for a field holding
  // several, the list of those chosen to add.
  chosen: { type: [Object, Array], default: null },
  // The field's own problem (it's required), shown under it.
  errorMessages: { type: String, default: "" },
  // Its file is going up or being taken away: the card shows how much has gone, with Cancel.
  busy: { type: Boolean, default: false },
  // Of several chosen (D-334), the one going up or that didn't; without it, the first.
  goingFile: { type: Object, default: null },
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
const several = computed(() => isMultiple(props.field));
// A field holding several: the files it keeps, and those chosen to add, each by its place in the lists.
const held = computed(() => (Array.isArray(props.current) ? [...props.current] : []).filter((file) => file?.path));
const adding = computed(() => (Array.isArray(props.chosen) ? props.chosen : []));
const room = computed(() => FILES_MAX - held.value.length - adding.value.length);
const hrefOf = (file) => fileUrl(null, file.path, { download: !picture.value, chat: null });
const removeHeld = (file) => emit("update:current", held.value.filter((each) => each.path !== file.path));
const isGoing = (file, index) => (props.goingFile ? file === props.goingFile : index === 0);
const removeChosen = (index) => emit("update:chosen", adding.value.filter((_, at) => at !== index));
/** Files chosen: the one, or (several) added to those chosen already, as many as there is room for. */
function chose(files) {
  if (!files.length) return;
  if (several.value) emit("update:chosen", [...adding.value, ...files.slice(0, Math.max(0, room.value))]);
  else emit("update:chosen", files[0]);
}
const href = computed(() => (props.current?.path ? fileUrl(null, props.current.path, { download: !picture.value, chat: null }) : ""));
// The stored picture that couldn't load (`pictureFailed`, by its path) says so in its 72px box (AppPictureFailed).
const failedPath = ref("");
const pictureFailed = () => (failedPath.value = props.current?.path || "");
const pictureGone = computed(() => Boolean(props.current?.path) && failedPath.value === props.current.path);
// Each of several, by its path.
const failedPaths = ref(new Set());
const heldFailed = (file) => (failedPaths.value = new Set([...failedPaths.value, file.path]));
const label = computed(() => props.field.label + (props.field.options?.required ? " *" : ""));
// In an app's own form (`inApp`) Choose is Material 3's tonal button, as the app's parts are; in My data's record
// dialog, around the apps, Mercbot's pill (docs/ui-style.md, section 6).
const chooser = ref(null);
// A picture field on a phone or tablet also takes a photo with the camera (D-140), inside the page (D-230): the phone's
// own camera app took the page to the background, where Android may close it, and the photo and the form were lost.
const touch = pageMatchesMedia("(pointer: coarse)");
const photographing = ref(false);
const photoTaken = (file) => chose([file]);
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
    chose(await native.pick(source, { accept: picture.value ? PICTURE_TYPES : undefined, multiple: several.value }) || []);
  } catch (error) {
    nativeProblem.value = error?.message || "That didn't work. Try again.";
  }
}
const choose = () => {
  const source = picture.value ? "photos" : "files";
  if (hasSource(source)) fromPhone(source);
  else chooser.value?.click();
};
// A field holding several adds more ("Add a picture"); one holding one chooses its file.
const chooseWords = computed(() => {
  if (several.value && (held.value.length || adding.value.length)) return picture.value ? "Add a picture" : "Add a file";
  return picture.value ? "Choose a picture" : "Choose a file";
});
const takePhoto = () => (hasSource("camera") ? fromPhone("camera") : (photographing.value = true));
const canPhotograph = computed(() => picture.value && (hasSource("camera") || touch));
const canScan = computed(() => !picture.value && hasSource("scan"));
const picked = (event) => {
  const files = [...(event.target.files || [])];
  event.target.value = "";
  chose(files);
};
</script>

<template>
  <div class="record-file mb-4">
    <div class="record-file__label mb-text-12">{{ label }}</div>
    <template v-if="several">
      <div v-for="file in held" :key="file.path" class="d-flex align-center ga-3 mb-2">
        <AppPictureFailed v-if="picture && failedPaths.has(file.path)" :name="file.name" :size="72" rounded="lg" />
        <v-img v-else-if="picture" :src="hrefOf(file)" :alt="file.name" width="72" height="72" cover rounded="lg" class="flex-grow-0 bg-surface-container-low" @error="heldFailed(file)" />
        <v-icon v-else icon="$attachFile" color="on-surface-variant" />
        <div class="flex-grow-1 mb-text-13 text-truncate">
          <a :href="hrefOf(file)" target="_blank" rel="noopener">{{ file.name }}</a>
          <div class="mb-text-12 text-on-surface-variant">{{ formatSize(file.size) }}</div>
        </div>
        <v-btn variant="text" size="small" :disabled="busy || disabled" :aria-label="`Remove ${file.name}`" @click="removeHeld(file)">Remove</v-btn>
      </div>
      <UploadCard
        v-for="(file, index) in adding"
        :key="`${index}:${file.name}`"
        class="mb-2"
        :name="file.name"
        :size="file.size ?? null"
        :going="busy && isGoing(file, index)"
        :percent="isGoing(file, index) ? progress : null"
        :problem="isGoing(file, index) ? problem : ''"
        :picture="picture"
        @cancel="emit('cancel')"
        @retry="emit('retry')"
        @remove="removeChosen(index)"
      />
    </template>
    <UploadCard
      v-else-if="chosen"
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
    <div v-if="several ? room > 0 : !chosen && !current" class="d-flex flex-wrap ga-2">
      <v-btn v-if="inApp" variant="tonal" :prepend-icon="picture ? '$image' : '$attachFile'" :disabled="busy || disabled" @click="choose">
        {{ chooseWords }}
      </v-btn>
      <MercbotPill v-else :disabled="busy || disabled" @click="choose">
        <v-icon :icon="picture ? '$image' : '$attachFile'" size="16" aria-hidden="true" />{{ chooseWords }}
      </MercbotPill>
      <v-btn v-if="canPhotograph" variant="text" prepend-icon="$photoCameraFilled" :disabled="busy || disabled" @click="takePhoto">Take a photo</v-btn>
      <v-btn v-if="canScan" variant="text" prepend-icon="$article" :disabled="busy || disabled" @click="fromPhone('scan')">Scan a document</v-btn>
    </div>
    <div v-if="several && room <= 0" class="record-file__full mb-text-12 text-on-surface-variant">{{ `At most ${FILES_MAX} ${picture ? "pictures" : "files"}: remove one to add another.` }}</div>
    <div v-if="errorMessages" class="record-file__problem mb-text-12 text-error" role="alert">{{ errorMessages }}</div>
    <div v-if="nativeProblem" class="record-file__problem mb-text-12 text-error" role="alert">{{ nativeProblem }}</div>
    <!-- eslint-disable-next-line vue/no-restricted-syntax -- a file picker: the browser's own chooser, opened by the field's buttons -->
    <input
      ref="chooser"
      type="file"
      :accept="picture ? 'image/png,image/jpeg,image/gif,image/webp' : undefined"
      :aria-label="`Choose ${field.label.toLowerCase()}`"
      :multiple="several"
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

.record-file__problem,
.record-file__full {
  margin-top: 4px;
}
</style>
