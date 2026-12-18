<script setup>
import { computed, ref } from "vue";
import { useEscapeToClose } from "@/components/mercbot/useEscapeToClose.js";
import { useViewerFocus } from "@/components/mercbot/useViewerFocus.js";
import { useSnackbar } from "./useSnackbar.js";
import ViewActions from "./ViewActions.vue";
import ViewSurface from "./ViewSurface.vue";

// A view opened from its card, the Library or search (D-55): drawn live, with what people do with it. Its Open puts it
// on its own screen in the bar (D-202), and the viewer closes.
const props = defineProps({
  slug: { type: String, required: true },
  title: { type: String, required: true }
});
const emit = defineEmits(["close"]);
const loaded = ref(null);
const missing = ref(false);
const reloads = ref(0);
useEscapeToClose(() => emit("close"));
// It keeps the keyboard while open, as the other full-screen viewers do: focus moves in, Tab goes round inside, and focus
// goes back to what opened it as it closes.
const root = ref(null);
useViewerFocus(computed(() => ({ $el: root.value })));
// A version restored says so, and the view is drawn again as it now is.
const { snackbar, notify, timeout: snackbarTimeout } = useSnackbar();
function restored(result) {
  notify(`Restored as version ${result.number}.`);
  reloads.value += 1;
}
</script>

<template>
  <div ref="root" class="mb-view-viewer" role="dialog" aria-modal="true" :aria-label="loaded?.app.name || props.title" @click.self="emit('close')">
    <v-theme-provider theme="dark" with-background class="mb-view-viewer__bar">
      <v-icon icon="$dashboard" size="20" />
      <span class="mb-view-viewer__name">{{ loaded?.app.name || title }}</span>
      <ViewActions v-if="loaded" :loaded="loaded" @restored="restored" @retired="emit('close')" @opened="emit('close')" />
      <button type="button" class="mb-view-viewer__close" aria-label="Close" @click="emit('close')"><v-icon icon="$close" size="18" /></button>
    </v-theme-provider>
    <div class="mb-view-viewer__body" @click.self="emit('close')">
      <div class="mb-view-viewer__sheet">
        <p v-if="missing" class="mb-0">This view was retired.</p>
        <ViewSurface v-else :slug="slug" :reloads="reloads" @loaded="loaded = $event" @missing="missing = true" />
      </div>
    </div>
    <v-snackbar v-model="snackbar.open" :color="snackbar.color" :timeout="snackbarTimeout">{{ snackbar.text }}</v-snackbar>
  </div>
</template>

<style scoped>
.mb-view-viewer {
  position: fixed;
  inset: 0;
  z-index: 2400;
  display: flex;
  flex-direction: column;
  background: rgba(var(--v-theme-scrim), 0.85);
}

.mb-view-viewer__bar {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 56px;
  margin-bottom: 12px;
  padding: 4px 16px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
}

.mb-view-viewer__name {
  flex: 1;
  min-width: 80px;
  overflow: hidden;
  font-size: 14px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* A 32px circle with a 48px target around it. */
.mb-view-viewer__close {
  position: relative;
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 50%;
  background: rgba(var(--v-theme-on-surface), 0.16);
  color: rgb(var(--v-theme-on-surface));
  cursor: pointer;
}

.mb-view-viewer__close::before {
  content: "";
  position: absolute;
  inset: -8px;
}

.mb-view-viewer__body {
  display: flex;
  flex: 1;
  justify-content: center;
  min-height: 0;
  padding: 0 24px 32px;
  overflow-y: auto;
}

.mb-view-viewer__sheet {
  width: 100%;
  max-width: 960px;
  height: max-content;
  padding: 24px;
  border-radius: 8px;
  background: rgb(var(--v-theme-surface));
}

@media (max-width: 599px) {
  .mb-view-viewer__body {
    padding: 0 8px 16px;
  }

  .mb-view-viewer__sheet {
    padding: 16px;
  }
}
</style>
