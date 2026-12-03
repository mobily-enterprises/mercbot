<script setup>
import { initialsOf } from "./appListItems.js";
import { shownField } from "./appRuntime.js";
import { computed, inject, ref } from "vue";
import { APP_SCREEN_KEY } from "./screenKeys.js";
import { fileUrl } from "@/components/mercbot/filesApi.js";

// A `header` part: a record page's head. A 56px picture when `image` gives one, else the title's initials on a
// primary-container circle; then the title (headline-small) and the subtitle (body-medium, on-surface-variant), 16px
// from the picture, with 8px above and below. `title`, `subtitle` and `image` are words or formulas; a picture is read
// as AppList reads one: a stored picture's address, and only where the home shows pictures.
const props = defineProps({
  node: { type: Object, required: true },
  scope: { type: Object, default: () => ({}) }
});

/** @type {import("../../types.js").ScreenRuntime} */
const runtime = inject(APP_SCREEN_KEY);
const said = (setting) => {
  const field = shownField(runtime, setting);
  if (field !== null) return field;
  const result = setting === undefined ? "" : runtime.evaluate(setting, props.scope);
  return result === undefined || result === null ? "" : String(result);
};
const title = computed(() => said(props.node.title));
const subtitle = computed(() => said(props.node.subtitle));
// The first letters of the title's first two words.
const initials = computed(() => initialsOf(title.value));
// The picture a record gives; one that can't be read gives way to the initials. A picture field the image names
// ("=data.<query>.<field>") is read from the record, since formulas see a file only by its name.
const failed = ref(false);
function storedPicture(setting) {
  const match = /^=data\.(\w+)\.(\w+)$/u.exec(String(setting));
  const field = match && runtime.queryTable(match[1])?.fields.find((entry) => entry.key === match[2]);
  return field ? runtime.data?.[match[1]]?.[field.key] : runtime.evaluate(setting, props.scope);
}
const picture = computed(() => {
  const stored = props.node.image !== undefined && runtime.showsPictures ? storedPicture(props.node.image) : null;
  return stored?.path && !failed.value ? { src: fileUrl(null, stored.path, { download: false, chat: null }), name: stored.name || title.value } : null;
});
</script>

<template>
  <div class="app-header">
    <img v-if="picture" class="app-header__picture" :src="picture.src" :alt="picture.name" @error="failed = true">
    <span v-else class="app-header__initials" aria-hidden="true">{{ initials }}</span>
    <div class="app-header__words">
      <h2 class="app-header__title">{{ title }}</h2>
      <p v-if="subtitle" class="app-header__subtitle">{{ subtitle }}</p>
    </div>
  </div>
</template>

<style scoped>
.app-header {
  display: flex;
  align-items: center;
  gap: 16px;
  padding-block: 8px;
}
.app-header__picture,
.app-header__initials {
  flex: none;
  width: 56px;
  height: 56px;
  border-radius: 50%;
}
.app-header__picture {
  object-fit: cover;
}
.app-header__initials {
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 22px;
  line-height: 28px;
  font-weight: 600;
  background: rgb(var(--v-theme-primary-container));
  color: rgb(var(--v-theme-on-primary-container));
}
.app-header__words {
  flex: 1 1 0;
  min-width: 0;
}
.app-header__words > * {
  margin: 0;
}
/* headline-small on the type scale (22/28 at 400), and body-medium (14/20). */
.app-header__title {
  font-size: 22px;
  line-height: 28px;
  font-weight: 400;
  overflow-wrap: anywhere;
}
.app-header__subtitle {
  font-size: 14px;
  line-height: 20px;
  color: rgb(var(--v-theme-on-surface-variant));
  overflow-wrap: anywhere;
}
</style>
