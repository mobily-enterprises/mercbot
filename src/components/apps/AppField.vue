<script setup>
import { computed, inject, reactive } from "vue";
import { FIELD_REFERENCE, ICON_PATHS, dayText, isDay, showValue } from "./appRuntime.js";
import { APP_SCREEN_KEY } from "./screenKeys.js";
import { isFileField } from "@local/apps/shared";
import { fileUrl } from "@/components/mercbot/filesApi.js";
import AppPictureFailed from "./AppPictureFailed.vue";

// A `field` part (D-35) as Material 3's value-first read view (D-170): the value as the line's headline (15px, as a
// list item's title) and the field's label under it as its supporting text (12px, `on-surface-variant`), so a record's
// page reads as what it is ("2 bags", Unit) rather than as a form's labels. Its words start on the screen's keyline,
// where the list items' words do. A plain reference to a field is shown by its type; a picture field shows the picture.
// A row may carry an icon (the part's `icon`, a key of ICON_PATHS, else one for the field's type): then it is Material 3's
// two-line list item with a leading 24px icon in on-surface-variant, 16px before the words; a text, number or link field
// has none, and its row is as it was.
// Read by people as label then value: the label comes first in the page, the value first on screen. A date is written in
// the person's own locale, a script's whole-value day too; a field with nothing in it says "Not set", quietly, in the
// value's place, so the page keeps its rows and no dash stands for it. Long text keeps its line breaks (a newsletter's or
// an article's paragraphs, D-200).
const props = defineProps({
  node: { type: Object, required: true },
  scope: { type: Object, default: () => ({}) }
});

/** @type {import("../../types.js").ScreenRuntime} */
const runtime = inject(APP_SCREEN_KEY);
// "=data.<query>.<field>" reads the record directly.
const source = computed(() => {
  const match = /^=data\.(\w+)\.\w+$/u.exec(String(props.node.value || ""));
  return match ? { record: runtime.data[match[1]], table: runtime.queryTable(match[1]), name: match[1] } : null;
});
const loading = computed(() => Boolean(source.value) && runtime.loading.has(source.value.name));
const field = computed(() => {
  const key = FIELD_REFERENCE.exec(String(props.node.value || ""))?.[1];
  return key && source.value?.record && source.value.table ? source.value.table.fields.find((entry) => entry.key === key) || null : null;
});
const label = computed(() => String(runtime.evaluate(props.node.label, props.scope) ?? ""));
// What is stored, as a record or a formula gives it: empty is nothing, "", or a list or file without anything in it.
const stored = computed(() => (field.value ? source.value.record[field.value.key] : runtime.evaluate(props.node.value, props.scope)));
const empty = computed(() => {
  if (field.value?.type === "yesno") return false; // never set is off, as its switch shows it: "No"
  const raw = stored.value;
  return raw === undefined || raw === null || raw === "" || (Array.isArray(raw) && !raw.length) || (field.value && isFileField(field.value) && !raw?.name && !raw?.path);
});
const value = computed(() => {
  if (empty.value) return "Not set";
  if (field.value?.type === "yesno") return stored.value === true ? "Yes" : "No";
  if (field.value) return showValue(field.value, stored.value);
  return isDay(stored.value) ? dayText(stored.value) : String(stored.value);
});
// The icon a field's type has by default (a text, number or link field has none).
const TYPE_ICONS = { date: "calendar", datetime: "calendar", money: "money", email: "mail", phone: "phone", person: "person", longtext: "notes", choice: "tag", tags: "tag", yesno: "check", image: "picture", file: "document", url: "open" };
const icon = computed(() => {
  const named = ICON_PATHS[props.node.icon];
  return named || ICON_PATHS[TYPE_ICONS[field.value?.type]] || null;
});
const long = computed(() => field.value?.type === "longtext" && !empty.value);
// A picture that couldn't load (`pictureFailed`, by its file's path) says so in its 160px box (AppPictureFailed).
const failedPictures = reactive(new Set());
const pictureFailed = (path) => failedPictures.add(path);
const picture = computed(() => {
  const stored = field.value?.type === "image" && runtime.showsPictures ? source.value.record[field.value.key] : null;
  return stored?.path ? { src: fileUrl(null, stored.path, { download: false, chat: null }), name: stored.name, path: stored.path, failed: failedPictures.has(stored.path) } : null;
});
</script>

<template>
  <v-skeleton-loader v-if="loading" type="list-item-two-line" class="app-field app-field--loading" />
  <div v-else-if="icon" class="app-field-row">
    <v-icon :icon="icon" size="24" color="on-surface-variant" aria-hidden="true" />
    <dl class="app-field">
      <dt class="app-field__label">{{ label }}</dt>
      <dd class="app-field__value" :class="{ 'app-field__value--empty': empty, 'app-field__value--long': long }">
        <AppPictureFailed v-if="picture?.failed && !empty" :name="picture.name" :size="160" rounded="lg" />
        <v-img v-else-if="picture && !empty" :src="picture.src" :alt="picture.name" width="160" height="160" cover rounded="lg" class="bg-surface-container-low" @error="pictureFailed(picture.path)" />
        <template v-else>{{ value }}</template>
      </dd>
    </dl>
  </div>
  <dl v-else class="app-field">
    <dt class="app-field__label">{{ label }}</dt>
    <dd class="app-field__value" :class="{ 'app-field__value--empty': empty, 'app-field__value--long': long }">
      <AppPictureFailed v-if="picture?.failed && !empty" :name="picture.name" :size="160" rounded="lg" />
      <v-img v-else-if="picture && !empty" :src="picture.src" :alt="picture.name" width="160" height="160" cover rounded="lg" class="bg-surface-container-low" @error="pictureFailed(picture.path)" />
      <template v-else>{{ value }}</template>
    </dd>
  </dl>
</template>

<style scoped>
/* With an icon: the icon, 16px, then the two lines, which take the rest of the row. */
.app-field-row {
  display: flex;
  align-items: center;
  gap: 16px;
}
.app-field-row > dl {
  flex: 1 1 0;
  min-width: 0;
}
/* Material 3's two-line list item, value first: 56px at least, 8px above and below, no inset of its own (the screen's
   margin is its keyline). */
.app-field {
  display: flex;
  flex-direction: column-reverse;
  justify-content: center;
  min-height: 56px;
  margin: 0;
  padding: 8px 0;
}
.app-field--loading {
  padding: 0;
}
.app-field__value {
  margin: 0;
  font-size: 15px;
  line-height: 22px;
  color: rgb(var(--v-theme-on-surface));
  overflow-wrap: anywhere;
}
/* Long text: its own line breaks, so paragraphs read as paragraphs. */
.app-field__value--long {
  white-space: pre-line;
}
/* Nothing in it: the words stay at the value's size, so the row keeps its height, but quiet, as a caption is. */
.app-field__value--empty {
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-field__label {
  font-size: 12px;
  line-height: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
