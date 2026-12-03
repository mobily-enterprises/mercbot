<script setup>
import { computed, inject, onBeforeUnmount, provide, ref, shallowRef, useId, watch } from "vue";
import { useDisplay } from "vuetify";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import AppNode from "./AppNode.vue";
import { APP_DIALOG_KEY, APP_SCREEN_KEY } from "./screenKeys.js";
import { longForm, mainButtonIndex } from "./appDialogs.js";
import { useReturnFocus } from "../mercbot/useReturnFocus.js";

// A dialog part (D-35). Holding a long or complex form (more than two fields, a file or picture, line items:
// appDialogs.js `longForm`), it is Material 3's full-screen dialog on a phone (D-167): a top bar with Close, its title
// and the form's main action as a text button, which the form offers it (AppForm). A short form's dialog on a phone is
// the basic one below, at the window's top and never taller than what the keyboard leaves of it, so its fields and its
// actions stay in sight as the person types (the body scrolls when they don't fit). Wider it is Material 3's
// basic dialog in Mercbot's frame (D-170, docs/ui-style.md): 16px corners, 24px in, its title headline-small on the type
// scale (22px at 400), and, holding a form, the actions at its foot on the right as text buttons: Cancel, which closes
// it, then the form's main action, offered as on a phone. Either way it opens over the whole page, where Vuetify puts it
// (D-168): inside the app's area, whose CSS fence (`contain: paint`, appStyle.js) holds a fixed overlay, it was centred
// on the area's whole height and opened below the window on a long screen. Full screen it covers the app's bars and
// navigation too, as Material 3 draws it. It opens with openDialog and closes with closeDialog, Close, Cancel, Escape or
// a tap outside.
const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true },
  scope: { type: Object, default: () => ({}) }
});

/** @type {import("../../types.js").ScreenRuntime} */
const runtime = inject(APP_SCREEN_KEY);
const key = computed(() => `dialog:${props.node.key}`);
// Closed while its app's frame has no screen on show, for the moment Publish takes to open the live version in the
// draft's place (AppFrame.vue): watched as it changes (useReturnFocus), it's read before the frame draws again.
const open = computed({
  get: () => Boolean(runtime.dialogs?.[key.value]),
  set: (next) => {
    runtime.dialogs[key.value] = next;
  }
});
const { xs } = useDisplay();
const holdsForm = computed(() => (props.node.content || []).some((child) => child?.type === "form"));
const tableOf = (form) => (form.table ? runtime.tableNamed(form.table) : runtime.queryTable(runtime.referenced(form.record))) || null;
const fullscreen = computed(() => xs.value && holdsForm.value && longForm(props.node.content, tableOf));
// A short form's dialog on a phone: as tall as the visible window at most, which the keyboard shortens.
const keyboardSafe = computed(() => xs.value && holdsForm.value && !fullscreen.value);
// A form in the basic dialog, at any width: its title and actions stay in sight and its content scrolls between them, so
// a long form's Cancel and main action never run below the window.
const scrolls = computed(() => holdsForm.value && !fullscreen.value);
const visible = ref(null);
const measure = () => {
  visible.value = window.visualViewport ? Math.round(window.visualViewport.height) : null;
};
watch([open, keyboardSafe], ([shown, safe]) => {
  const viewport = typeof window === "undefined" ? null : window.visualViewport;
  if (!viewport) return;
  viewport.removeEventListener("resize", measure);
  if (shown && safe) {
    measure();
    viewport.addEventListener("resize", measure);
  }
}, { immediate: true });
onBeforeUnmount(() => {
  if (typeof window !== "undefined") window.visualViewport?.removeEventListener("resize", measure);
});
// Closed, it gives focus back to what opened it (a FAB, a row's button), so the keyboard keeps its place: its steps open
// it, with no activator for Vuetify to return focus to.
useReturnFocus(open);
const title = computed(() => String(runtime.evaluate(props.node.title, props.scope) ?? ""));
// Its title names it, for a screen reader as it opens.
const titleId = useId();
// The form's main action, in the top bar while the dialog fills the screen and at its foot otherwise: its words from the
// form's button as it's written, until the form offers it with its own state ({ label, disabled, press }).
const action = shallowRef(null);
const main = computed(() => {
  const form = (props.node.content || []).find((child) => child?.type === "form");
  const index = mainButtonIndex(form);
  return index >= 0 ? form.buttons[index] : null;
});
const barLabel = computed(() => action.value?.label ?? String(runtime.evaluate(main.value?.label, props.scope) ?? ""));
provide(APP_DIALOG_KEY, {
  fullscreen,
  // A form here offers its main action to the dialog, full screen or not.
  takesMain: holdsForm,
  offer(next) {
    action.value = next;
  }
});
</script>

<template>
  <v-dialog v-model="open" :fullscreen="fullscreen" :max-width="fullscreen ? undefined : 560" :scrollable="scrolls" :content-class="keyboardSafe ? 'app-dialog__content--keyboard' : undefined" class="app-dialog" :aria-labelledby="node.title ? titleId : undefined">
    <!-- One card either way, its content one element throughout: as the window crosses a phone's width (a tablet turned)
         the dialog changes its shape around the same form, which keeps what was typed. -->
    <v-card :rounded="fullscreen ? 0 : undefined" :class="fullscreen ? 'app-dialog__full' : ['app-dialog__card', { 'app-dialog__card--scrolls': scrolls, 'app-dialog__card--keyboard': keyboardSafe }]" :style="keyboardSafe && visible ? { maxHeight: `${visible - 32}px` } : undefined">
      <header v-if="fullscreen" class="app-dialog__bar">
        <v-btn icon="$close" variant="text" aria-label="Close" @click="open = false" />
        <span class="app-dialog__title mb-text-18 mb-text-strong" :id="titleId">{{ title }}</span>
        <v-btn v-if="main" v-pending="Boolean(action?.pending)" variant="text" color="primary" :disabled="!action || action.disabled" class="app-dialog__action" @click="!action.pending && action.press()">{{ barLabel }}</v-btn>
      </header>
      <h2 v-else-if="node.title" class="app-dialog__headline mb-text-22" :id="titleId">{{ title }}</h2>
      <div class="d-flex flex-column ga-4" :class="fullscreen ? 'app-dialog__body' : 'app-dialog__content'">
        <AppNode v-for="(child, index) in node.content" :key="index" :node="child" :path="`${path}/content/${index}`" :scope="scope" />
      </div>
      <div v-if="holdsForm && !fullscreen" class="app-dialog__actions">
        <v-btn variant="text" class="app-dialog__cancel" @click="open = false">Cancel</v-btn>
        <v-btn v-if="main" v-pending="Boolean(action?.pending)" variant="text" color="primary" :disabled="!action || action.disabled" class="app-dialog__action" @click="!action.pending && action.press()">{{ barLabel }}</v-btn>
      </div>
    </v-card>
  </v-dialog>
</template>

<style scoped>
/* A full-screen dialog is its bar over a body that scrolls on its own, so a field focused as it opens (or scrolled to)
   lands below the bar, never under it. */
.app-dialog__full {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.app-dialog__bar {
  flex: 0 0 auto;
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
/* Material 3's basic dialog in Mercbot's frame: 16px corners (docs/ui-style.md, section 4), 24px in, the headline 16px
   over the content and the actions 24px under it, at the right, 8px apart. */
.app-dialog__card {
  padding: 24px;
  border-radius: 16px;
}
.app-dialog__headline {
  margin: 0 0 16px;
  font-weight: 400;
  line-height: 28px;
}
.app-dialog__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 24px;
}
/* A form's basic dialog: its headline and actions stay put and its content scrolls between them, within the window
   (Vuetify's dialog keeps 24px clear above and below it). */
.app-dialog__card--scrolls {
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - 48px);
}
/* On a phone, within what the keyboard leaves of the window (its height set from the visual viewport while open; the
   dynamic viewport before). */
.app-dialog__card--keyboard {
  max-height: calc(100dvh - 32px);
}
.app-dialog__card--scrolls > .app-dialog__headline,
.app-dialog__card--scrolls > .app-dialog__actions {
  flex: 0 0 auto;
}
.app-dialog__card--scrolls > .app-dialog__content {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  /* Room for a focused field's floating label and its focus ring inside the scrolling box. */
  padding-top: 8px;
  margin-top: -8px;
}
.app-dialog__body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 16px 24px;
}
</style>

<style>
/* At the window's top on a phone, where the keyboard never reaches (Vuetify centres a dialog, which the keyboard covers). */
.v-overlay__content.app-dialog__content--keyboard {
  align-self: flex-start;
  margin-block: 16px;
  max-height: calc(100% - 32px);
}
</style>
