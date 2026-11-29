<script setup>
import { computed, inject, provide, shallowRef } from "vue";
import { useDisplay } from "vuetify";
import AppNode from "./AppNode.vue";
import { APP_DIALOG_KEY, APP_SCREEN_KEY, useAppArea } from "./screenKeys.js";
import { mainButtonIndex } from "./appDialogs.js";

// A dialog part (D-35). Holding a form, it is Material 3's full-screen dialog on a phone (D-167): a top bar with Close,
// its title and the form's main action as a text button, which the form offers it (AppForm). Wider, and without a form,
// it stays an ordinary dialog inside the app's area. Full screen it covers the whole screen, the app's bars and its
// navigation too, as Material 3 draws it. It opens with openDialog and closes with closeDialog, Close, Escape or a
// tap outside.
const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true },
  scope: { type: Object, default: () => ({}) }
});

/** @type {import("../../types.js").ScreenRuntime} */
const runtime = inject(APP_SCREEN_KEY);
const appArea = useAppArea();
const key = computed(() => `dialog:${props.node.key}`);
const open = computed({
  get: () => Boolean(runtime.dialogs[key.value]),
  set: (next) => {
    runtime.dialogs[key.value] = next;
  }
});
const { smAndDown } = useDisplay();
const holdsForm = computed(() => (props.node.content || []).some((child) => child?.type === "form"));
const fullscreen = computed(() => smAndDown.value && holdsForm.value);
const title = computed(() => String(runtime.evaluate(props.node.title, props.scope) ?? ""));
// The form's main action, in the top bar while the dialog fills the screen: its words from the form's button as it's
// written, until the form offers it with its own state ({ label, disabled, press }).
const action = shallowRef(null);
const main = computed(() => {
  const form = (props.node.content || []).find((child) => child?.type === "form");
  const index = mainButtonIndex(form);
  return index >= 0 ? form.buttons[index] : null;
});
const barLabel = computed(() => action.value?.label ?? String(runtime.evaluate(main.value?.label, props.scope) ?? ""));
provide(APP_DIALOG_KEY, {
  fullscreen,
  offer(next) {
    action.value = next;
  }
});
</script>

<template>
  <v-dialog v-model="open" :fullscreen="fullscreen" :max-width="fullscreen ? undefined : 560" :attach="fullscreen ? undefined : appArea || undefined" class="app-dialog">
    <v-card :rounded="fullscreen ? 0 : 'lg'" :class="fullscreen ? 'app-dialog__full' : 'pa-4'">
      <header v-if="fullscreen" class="app-dialog__bar">
        <v-btn icon="$close" variant="text" aria-label="Close" @click="open = false" />
        <span class="app-dialog__title mb-text-18 mb-text-strong">{{ title }}</span>
        <v-btn v-if="main" variant="text" color="primary" :disabled="!action || action.disabled" class="app-dialog__action" @click="action.press()">{{ barLabel }}</v-btn>
      </header>
      <div v-else-if="node.title" class="mb-3 mb-text-18 mb-text-strong">{{ title }}</div>
      <div class="d-flex flex-column ga-4" :class="{ 'app-dialog__body': fullscreen }">
        <AppNode v-for="(child, index) in node.content" :key="index" :node="child" :path="`${path}/content/${index}`" :scope="scope" />
      </div>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.app-dialog__bar {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 56px;
  padding: 0 4px;
  padding-top: env(safe-area-inset-top);
  background: rgb(var(--v-theme-surface));
}
.app-dialog__title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.app-dialog__body {
  padding: 8px 16px 24px;
}
</style>
