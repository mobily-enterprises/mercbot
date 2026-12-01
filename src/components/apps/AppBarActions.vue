<script setup>
import { computed, inject, ref } from "vue";
import MercbotConfirmDialog from "@/components/mercbot/MercbotConfirmDialog.vue";
import MercbotTooltip from "@/components/mercbot/MercbotTooltip.vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { ICON_PATHS } from "./appRuntime.js";
import { APP_SCREEN_KEY } from "./screenKeys.js";
import AppMoreMenu from "./AppMoreMenu.vue";
import { BAR_ICONS, barActions, destructive } from "./appPanes.js";

// A screen's actions in its top app bar (D-170, Material 3): the first two (one in a compact window) as icon buttons
// named by their labels, with them as their tooltips, and the rest in the bar's overflow menu, where a destructive one
// (it puts a record away) is always, last, in `error`, and asks first in its own words. Each runs its own steps on the
// screen on show. Its menu ends with `more`'s groups (on a phone, the platform's own entries), so the bar has one
// overflow menu, its groups apart only where both have entries.
const props = defineProps({
  // The screen's `actions` part, with its place: { node, path }.
  part: { type: Object, required: true },
  // How many show as icon buttons: Material 3's compact bar has room for one beside its title and the Ask pill.
  icons: { type: Number, default: BAR_ICONS },
  // The menu's other groups of entries, after the screen's own (AppMoreMenu's entries).
  more: { type: Array, default: () => [] }
});

/** @type {import("../../types.js").ScreenRuntime} */
const runtime = inject(APP_SCREEN_KEY);
const shows = (node) => node.showIf === undefined || runtime.evaluate(node.showIf) === true;
const actions = computed(() => barActions(props.part, props.icons, shows));
const words = (value) => String(runtime.evaluate(value) ?? "");
const off = (button) => runtime.evaluate(button.node.disabled) === true;

const asking = ref(null);
const confirming = computed({
  get: () => asking.value !== null,
  set: (open) => {
    if (!open) asking.value = null;
  }
});
const run = (button) => runtime.run(`${button.path}/do`);
function press(button) {
  if (runtime.busy.value) return;
  if (button.node.confirm) asking.value = button;
  else run(button);
}
const menu = computed(() => [
  actions.value.overflow.map((button) => ({
    key: button.path,
    title: words(button.node.label),
    icon: ICON_PATHS[button.node.icon],
    destructive: destructive(button.node.do),
    disabled: off(button),
    select: () => press(button)
  })),
  ...props.more
]);
</script>

<template>
  <div class="app-bar-actions">
    <MercbotTooltip v-for="button in actions.icons" :key="button.path" :text="words(button.node.label)">
      <template #default="{ props: tip }">
        <v-btn
          v-bind="tip"
          :icon="ICON_PATHS[button.node.icon] || ICON_PATHS.apps"
          variant="text"
          :aria-label="words(button.node.label)"
          :disabled="off(button)"
          v-pending="runtime.busy.value"
          @click="press(button)"
        />
      </template>
    </MercbotTooltip>
    <AppMoreMenu :groups="menu" testid="app-bar-more" />
    <MercbotConfirmDialog
      v-model="confirming"
      :title="asking ? words(asking.node.confirm) : ''"
      :confirm-label="asking ? words(asking.node.label) : ''"
      :danger="Boolean(asking && destructive(asking.node.do))"
      @confirm="run(asking)"
    />
  </div>
</template>

<style scoped>
.app-bar-actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
}
</style>
