<script setup>
import { computed, inject, onBeforeUnmount, provide, ref, shallowRef, useId, watch } from "vue";
import { useDisplay } from "vuetify";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import AppNode from "./AppNode.vue";
import { APP_DIALOG_KEY, APP_SCREEN_KEY } from "./screenKeys.js";
import { asksQuestion, dialogForm, longForm, mainButtonIndex } from "./appDialogs.js";
import { dialogRows } from "@local/apps/shared";
import { useReturnFocus } from "../mercbot/useReturnFocus.js";

// A dialog part (D-35). Holding a long or complex form (more than two fields, a file or picture, line items:
// appDialogs.js `longForm`), it is Material 3's full-screen dialog on a phone (D-167): a top bar with Close, its title
// and the form's main action as a text button, which the form offers it (AppForm). A short form's dialog on a phone is
// the basic one below, at the window's top and never taller than what the keyboard leaves of it, so its fields and its
// actions stay in sight as the person types (the body scrolls when they don't fit). Wider it is Material 3's
// basic dialog in Mercbot's frame (D-170, docs/ui-style.md): 16px corners, 24px in, its title headline-small on the type
// scale (22px at 400), and its actions at its foot on the right as text buttons: holding a form (anywhere in it, a row's,
// a grid's or a tab's too), Cancel, which closes it, then the form's main action, offered as on a phone; a form with no
// buttons, whose files and pictures go on the record as they're chosen, Done. Holding none, one text button that closes
// it: Cancel when it asks a question, a button of its own committing the answer (closing it or going to a screen, as
// "Remove it?" with its Remove: Material 3's confirming dialog is dismissed with Cancel), else Done, as its controls act
// at once. Either way it opens over the whole page, where Vuetify puts it (D-168): inside the app's area, whose CSS fence
// (`contain: paint`, appStyle.js) holds a fixed overlay, it was centred on the area's whole height and opened below the
// window on a long screen. Full screen it covers the app's bars and navigation too, as Material 3 draws it. It opens
// with openDialog and closes with closeDialog, Close, Cancel, Done, Escape or a tap outside. Opened from a row with that
// row (D-334, `{ "openDialog": { "key", "row": "=row" } }`), its parts read `row` as the row's own parts do, and its
// buttons are pressed with the row's id.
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
// What its parts see: the screen's, and the row it was opened with when its steps open it with one.
const rowsQuery = computed(() => dialogRows(runtime.screen).get(props.node.key));
const shownScope = computed(() => {
  if (rowsQuery.value === undefined) return props.scope;
  const row = runtime.rowScope(`=data.${rowsQuery.value}`, runtime.dialogRows[key.value] ?? null);
  return { ...props.scope, ...row, variables: { ...props.scope.variables, ...row.variables }, values: { ...props.scope.values, ...row.values } };
});
const { xs } = useDisplay();
const form = computed(() => dialogForm(props.node.content));
const holdsForm = computed(() => form.value !== null);
// Its foot's Cancel closes it without what the person was answering or typing: a question (a button of its own commits
// the answer) or a form with buttons to save it. A form with none puts what's chosen (a file, a picture) on the record at
// once, as a dialog's controls without a form act at once: then it ends in Done.
const cancels = computed(() => (holdsForm.value ? Array.isArray(form.value.buttons) && form.value.buttons.length > 0 : asksQuestion(props.node.content)));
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
const title = computed(() => String(runtime.evaluate(props.node.title, shownScope.value) ?? ""));
// Its title names it, for a screen reader as it opens.
const titleId = useId();
// The form's main action, in the top bar while the dialog fills the screen and at its foot otherwise: its words from the
// form's button as it's written, until the form offers it with its own state ({ label, disabled, press }).
const action = shallowRef(null);
const main = computed(() => {
  const index = mainButtonIndex(form.value);
  return index >= 0 ? form.value.buttons[index] : null;
});
const barLabel = computed(() => action.value?.label ?? String(runtime.evaluate(main.value?.label, shownScope.value) ?? ""));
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
        <AppNode v-for="(child, index) in node.content" :key="index" :node="child" :path="`${path}/content/${index}`" :scope="shownScope" />
      </div>
      <!-- Material 3's basic dialog always ends in its actions: Cancel, then a form's main action, or Done alone. -->
      <div v-if="!fullscreen" class="app-dialog__actions">
        <v-btn v-if="cancels" variant="text" class="app-dialog__cancel" @click="open = false">Cancel</v-btn>
        <v-btn v-else variant="text" color="primary" class="app-dialog__done" @click="open = false">Done</v-btn>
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
