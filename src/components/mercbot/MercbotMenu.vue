<script setup>
import { computed, mergeProps, ref, useId, useSlots, watch } from "vue";

// Every popup of actions or choices (docs/ui-style.md, "Menus"): Vuetify's v-menu, in Mercbot's popover, which is a menu
// to a screen reader and from the keyboard as WAI-ARIA's menu button pattern has it. Its opener, the activator slot,
// binds `props`: Vuetify's aria-haspopup="menu", aria-expanded and its keys, and the id the menu is named by. A menu
// opened at a `target` instead, with no opener of its own, is named by `label`. The default slot binds `menu` on the
// element holding the items (the v-list): role menu, its name and the keys. The items are the slot's own: each a
// `menuitem`, or a `menuitemradio` (one of a choice) or `menuitemcheckbox` (a setting) with aria-checked; one that can't
// be chosen has aria-disabled and tabindex -1, so the arrows still reach it and a screen reader says why.
// Vuetify's v-menu already gives the opener's ARIA, the opener's Down and Up opening the menu at its first and last
// item, Escape closing it with the focus back on the opener, and a pick (a click, or Enter or Space on a row) closing
// it the same way. This adds what it doesn't: the focus on the first item as the menu opens from a press of its opener
// (a click, Enter or Space; not as the pointer or the focus reaching a submenu's row opens it) or at its target; Up and
// Down over all the menu's items, wrapping, and Home and End (Vuetify's own list moves only inside one v-list, and onto
// any control in a row); and Tab, which closes the menu and moves on from its opener, as if pressed there. The
// v-menu's other props pass through.
defineOptions({ inheritAttrs: false });
const props = defineProps({
  label: { type: String, default: "" }
});
const open = defineModel({ type: Boolean, default: false });
const slots = useSlots();
const openerId = `mb-menu-${useId()}`;
const overlay = ref(null);
let pressed = false;
// What had the focus as the menu opened: its opener, or for a menu at a target the control that opened it.
let focusedBefore = null;

const openerProps = (activator) => mergeProps(activator, { id: openerId, onClick: () => { pressed = true; } });
const MOVES = { ArrowDown: 1, ArrowUp: -1, Home: "first", End: "last" };
const ITEMS = "[role='menuitem'], [role='menuitemradio'], [role='menuitemcheckbox']";

/** The element the menu was opened from: its opener, or what had the focus as it opened at its target. */
const opener = () => document.getElementById(openerId) ?? focusedBefore;
// A screen may put the focus back on the opener itself, before a dialog its pick opens notes where the focus was.
defineExpose({ opener });

/** The focus moved to `items[from]`, or on from there by `step` until an item takes it (one that can't is passed). */
function focusFrom(items, from, step) {
  for (let tries = 0, at = from; tries < items.length; tries += 1, at = (at + step + items.length) % items.length) {
    items[at].focus();
    if (document.activeElement === items[at]) return;
  }
}

function onKeydown(event) {
  if (event.key === "Tab") {
    // The menu closes, and the browser's own move for this Tab goes on from the opener.
    event.stopImmediatePropagation();
    open.value = false;
    opener()?.focus({ preventScroll: true });
    return;
  }
  const move = MOVES[event.key];
  if (!move || event.altKey || event.ctrlKey || event.metaKey || ["INPUT", "TEXTAREA"].includes(event.target.tagName)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const items = [...event.currentTarget.querySelectorAll(ITEMS)];
  if (!items.length) return;
  const at = items.findIndex((item) => item.contains(event.target));
  if (move === "first" || move === "last") focusFrom(items, move === "first" ? 0 : items.length - 1, move === "first" ? 1 : -1);
  else if (at < 0) focusFrom(items, move > 0 ? 0 : items.length - 1, move);
  else focusFrom(items, (at + move + items.length) % items.length, move);
}

// The menu shows only once placed, a frame or more after it opens, and can't take the focus before; its first item is
// tried each frame for a few, unless the focus is in the menu already (Vuetify's Down or Up on the opener put it there).
function focusFirstItem(frames = 10) {
  const content = overlay.value.contentEl;
  if (!open.value || !content || content.contains(document.activeElement)) return;
  const items = [...content.querySelectorAll(ITEMS)];
  if (items.length) focusFrom(items, 0, 1);
  if (!content.contains(document.activeElement) && frames > 1) requestAnimationFrame(() => focusFirstItem(frames - 1));
}
watch(open, (isOpen) => {
  if (isOpen) focusedBefore = document.activeElement;
  if (isOpen && (pressed || !slots.activator)) requestAnimationFrame(() => focusFirstItem());
  pressed = false;
});

const menu = computed(() => ({
  role: "menu",
  "aria-labelledby": slots.activator ? openerId : undefined,
  "aria-label": slots.activator ? undefined : props.label || undefined,
  onKeydownCapture: onKeydown
}));
</script>

<template>
  <v-menu ref="overlay" v-bind="$attrs" v-model="open" content-class="mb-popover">
    <template v-if="$slots.activator" #activator="{ props: activator, isActive }">
      <slot name="activator" :props="openerProps(activator)" :is-active="isActive" />
    </template>
    <slot :menu="menu" />
  </v-menu>
</template>
