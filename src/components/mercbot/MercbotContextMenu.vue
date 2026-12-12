<script setup>
import { onBeforeUnmount, ref, watch } from "vue";
import MercbotMenu from "./MercbotMenu.vue";

// A right-click menu at the pointer, a MercbotMenu (docs/ui-style.md, "Menus"). Items: { title, icon, run, danger,
// disabled }, { divider: true }, or { title, icon, submenu: [items] }, a submenu named by its row; a submenu's item
// with `checked` (true or false) is one of a choice, a menuitemradio saying whether it's checked, for a screen reader,
// as its tick does for the eye. A bot's message adds a row of reactions above them, the chosen one marked; picking one
// emits `react`. It takes the keyboard as it opens, so the arrows reach its rows (the Library's "…" opens it too),
// and as it closes it gives focus back to what had it, unless that moved elsewhere meanwhile: it has no opener of its
// own, which Vuetify would give it back to.
// Picking a row or a reaction closes it here, at once. Vuetify's own close on a click in a menu is off: it closes the
// menu again 40 ms later, on a timer, which closed a menu opened again meanwhile by another right-click (26 Nov).
const open = defineModel({ type: Boolean, default: false });
defineProps({
  target: { type: Array, default: () => [0, 0] },
  items: { type: Array, default: () => [] },
  reactions: { type: Array, default: () => [] },
  chosenReaction: { type: String, default: null }
});
const emit = defineEmits(["react"]);
const list = ref(null);
let opener = null;
let heldArrow = null;

const content = () => list.value?.$el.closest(".v-overlay__content");

// The menu can take focus only once it shows: its opening transition keeps it hidden until it's placed, a frame or
// two after it opens, longer on a busy machine. An arrow pressed before then (Enter then ArrowDown, typed quickly)
// would reach what still has focus, "…" or the page, and be lost. It is held instead, and given to the menu as it
// takes focus, so the focus ends on the first row (or, for ArrowUp, the last) as if pressed then: the menu itself
// (Vuetify's, focused as it opens) is given the arrow; its first row (MercbotMenu's, focused as it opens) has
// ArrowDown's place already, and ArrowUp goes on to the last row (End).
function holdArrow(event) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  event.stopImmediatePropagation();
  heldArrow = event.key;
}

function giveHeldArrow(event) {
  if (!content()?.contains(event.target)) return;
  stopHolding();
  const key = event.target === content() ? heldArrow : heldArrow === "ArrowUp" ? "End" : null;
  if (key) event.target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  heldArrow = null;
}

function stopHolding() {
  document.removeEventListener("keydown", holdArrow, { capture: true });
  document.removeEventListener("focusin", giveHeldArrow, { capture: true });
}

watch(open, (isOpen) => {
  if (isOpen) {
    opener = document.activeElement;
    document.addEventListener("keydown", holdArrow, true);
    document.addEventListener("focusin", giveHeldArrow, true);
    return;
  }
  stopHolding();
  heldArrow = null;
  if (opener?.isConnected && content()?.contains(document.activeElement)) opener.focus();
  opener = null;
});

onBeforeUnmount(stopHolding);

/** Whether a submenu's item is one of a choice: it says whether it's checked. */
const choiceOf = (item) => typeof item.checked === "boolean";

function runItem(item) {
  open.value = false;
  item.run();
}

function react(emoji) {
  open.value = false;
  emit("react", emoji);
}
</script>

<template>
  <MercbotMenu v-model="open" :target="target" context-menu location="bottom start" :close-on-content-click="false">
    <template #default="{ menu }">
      <v-list ref="list" v-bind="menu" density="compact" class="mb-menu py-1" width="228">
        <template v-if="reactions.length">
          <div class="mb-menu__reactions" role="group" aria-label="Reactions">
            <button
              v-for="emoji in reactions"
              :key="emoji"
              type="button"
              class="mb-menu__reaction"
              :class="{ 'mb-menu__reaction--chosen': chosenReaction === emoji }"
              :aria-label="`React with ${emoji}`"
              :aria-pressed="chosenReaction === emoji"
              @click="react(emoji)"
            >
              {{ emoji }}
            </button>
          </div>
          <v-divider class="my-1" />
        </template>
        <template v-for="(item, index) in items" :key="index">
          <v-divider v-if="item.divider" class="my-1" />
          <MercbotMenu v-else-if="item.submenu" open-on-hover location="end" :offset="4" :close-on-content-click="false">
            <template #activator="{ props: submenuProps }">
              <v-list-item v-bind="submenuProps" min-height="32" class="px-3" role="menuitem">
                <template #prepend><v-icon :icon="item.icon" size="14" /></template>
                <span class="mb-menu__text">{{ item.title }}</span>
                <template #append><v-icon icon="$chevronRight" size="14" /></template>
              </v-list-item>
            </template>
            <template #default="{ menu: submenu }">
              <v-list v-bind="submenu" density="compact" class="mb-menu py-1" width="200" max-height="320" style="overflow-y: auto">
                <template v-for="(sub, subIndex) in item.submenu" :key="subIndex">
                  <v-divider v-if="sub.divider" class="my-1" />
                  <v-list-item
                    v-else
                    min-height="32"
                    class="px-3"
                    :role="choiceOf(sub) ? 'menuitemradio' : 'menuitem'"
                    :aria-checked="choiceOf(sub) ? String(sub.checked) : undefined"
                    :disabled="sub.disabled"
                    @click="runItem(sub)"
                  >
                    <template #prepend><v-icon :icon="sub.checked ? '$check' : sub.icon || '$check'" size="14" :style="{ opacity: sub.checked || sub.icon ? 1 : 0 }" /></template>
                    <span class="mb-menu__text">{{ sub.title }}</span>
                  </v-list-item>
                </template>
              </v-list>
            </template>
          </MercbotMenu>
          <v-list-item
            v-else
            min-height="32"
            class="px-3"
            role="menuitem"
            :class="{ 'mb-menu__danger': item.danger }"
            :disabled="item.disabled"
            @click="runItem(item)"
          >
            <template #prepend><v-icon :icon="item.icon" size="14" /></template>
            <span class="mb-menu__text">{{ item.title }}</span>
          </v-list-item>
        </template>
      </v-list>
    </template>
  </MercbotMenu>
</template>

<style>
.mb-menu__text {
  font-size: 13px;
  white-space: nowrap;
}

.mb-menu__danger {
  color: rgb(var(--v-theme-error));
}

.mb-menu__reactions {
  display: flex;
  justify-content: space-between;
  padding: 2px 8px;
}

.mb-menu__reaction {
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 50%;
  background: transparent;
  font-size: 18px;
  line-height: 32px;
  cursor: pointer;
}

.mb-menu__reaction:hover,
.mb-menu__reaction--chosen {
  background: rgb(var(--v-theme-surface-container-high));
}
</style>
