<script setup>
import { computed, watch } from "vue";
import { useTheme } from "vuetify";
import { materialThemes } from "@jskit-ai/material-web/client";
import { DynamicColor, Hct, MaterialDynamicColors, SchemeMonochrome, argbFromHex, hexFromArgb } from "@material/material-color-utilities";
import { DEFAULT_THEME } from "@local/apps/shared";
import { theme as mercbotTheme } from "@/theme/index.js";

// An app's look (D-35, stage 3), through Vuetify only: Material 3's whole light or dark scheme generated from the app's
// one colour, in the person's own light or dark (the shell's, which follows Settings → Preferences) unless the home's
// look fixes one; defaults for density and corners; and one of a few font stacks. Wraps an app inside Mercbot and a
// public app.
const props = defineProps({ theme: { type: Object, default: () => DEFAULT_THEME } });

const vuetify = useTheme();
const look = computed(() => ({ ...DEFAULT_THEME, ...(props.theme || {}) }));
const dark = computed(() => look.value.mode === "dark" || (look.value.mode === "system" && vuetify.global.current.value.dark));
const name = computed(() => `app-${dark.value ? "dark" : "light"}-${look.value.color.slice(1).toLowerCase()}-${look.value.corners}`);

const ROUNDED = { square: 0, soft: "lg", round: "xl" };
// The same corners as a length, for what the defaults never reach (the app's dialogs, below).
const CORNER = { square: "0px", soft: "8px", round: "24px" };

// A colour with next to no hue, such as Shopping's #1C1C1C, has none for the tonal spot scheme to keep: it would make a
// teal scheme of a grey. Material's monochrome scheme draws it as it is, in black, white and greys.
const ACHROMATIC_CHROMA = 5;
const camelCase = (role) => role.replace(/-([a-z0-9])/gu, (_, letter) => letter.toUpperCase());
const channels = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(", ");
function monochrome(themes, color) {
  const source = Hct.fromInt(argbFromHex(color));
  for (const [mode, generated] of Object.entries(themes)) {
    const scheme = new SchemeMonochrome(source, mode === "dark", 0);
    const colors = generated.colors;
    for (const role of Object.keys(colors)) {
      const dynamic = MaterialDynamicColors[camelCase(role)];
      if (dynamic instanceof DynamicColor) colors[role] = hexFromArgb(dynamic.getArgb(scheme));
    }
    // Vuetify's own names and variables, as material-web maps them onto the roles.
    for (const role of Object.keys(colors)) if (/^on-surface-(dim|bright|light|container)/u.test(role)) colors[role] = colors["on-surface"];
    Object.assign(colors, { "surface-light": colors["surface-container-highest"], "primary-darken-1": colors["on-primary-container"], "secondary-darken-1": colors["on-secondary-container"] });
    Object.assign(generated.variables, {
      "border-color": channels(colors["outline-variant"]),
      "shadow-color": channels(colors.shadow),
      "theme-kbd": colors["surface-container-highest"],
      "theme-on-kbd": colors["on-surface"],
      "theme-code": colors["surface-container"],
      "theme-on-code": colors["on-surface"],
      "theme-on-dark": mode === "dark" ? colors["on-surface"] : colors.surface,
      "theme-on-light": mode === "dark" ? colors.surface : colors["on-surface"]
    });
  }
  return themes;
}

// The app's scheme, light and dark, from its colour, with JSKIT's material-web as the main theme's (src/theme/index.js):
// every role comes from it. Mercbot's own colours keep their hues (the link blue stays put, docs/ui-style.md section 1),
// and its fonts are the main theme's. Registered once per colour, mode and corners.
function register() {
  if (vuetify.themes.value[name.value]) return;
  const color = look.value.color;
  const colors = { ...mercbotTheme.colors, link: { value: mercbotTheme.colors.link, blend: false } };
  let themes = materialThemes(color, colors);
  if (Hct.fromInt(argbFromHex(color)).chroma < ACHROMATIC_CHROMA) themes = monochrome(themes, color);
  const generated = themes[dark.value ? "dark" : "light"];
  const base = vuetify.themes.value[dark.value ? "dark" : "light"].variables;
  vuetify.themes.value[name.value] = {
    dark: dark.value,
    colors: generated.colors,
    variables: { ...generated.variables, "font-heading": base["font-heading"], "font-body": base["font-body"], "app-corner": CORNER[look.value.corners] }
  };
}
watch(name, register, { immediate: true });

const defaults = computed(() => {
  const rounded = ROUNDED[look.value.corners];
  const field = { rounded };
  return {
    global: { density: look.value.density === "compact" ? "compact" : undefined },
    // A button stays Material 3's 40px with its 48px target whatever the look's density: compact made it 28px.
    VBtn: { rounded, density: "default" },
    VCard: { rounded },
    VTextField: field,
    VSelect: field,
    VCombobox: field,
    VAutocomplete: field,
    VTextarea: field
  };
});
</script>

<template>
  <v-theme-provider :theme="name" with-background>
    <v-defaults-provider :defaults="defaults">
      <div class="app-theme" :class="`app-theme--${look.font}`">
        <slot :look="look" />
      </div>
    </v-defaults-provider>
  </v-theme-provider>
</template>

<style scoped>
.app-theme {
  display: contents;
}
.app-theme--classic :deep(*) {
  font-family: "Helvetica Neue", Arial, sans-serif;
}
.app-theme--serif :deep(*) {
  font-family: Georgia, "Times New Roman", serif;
}
.app-theme--rounded :deep(*) {
  font-family: ui-rounded, "SF Pro Rounded", "Nunito", system-ui, sans-serif;
}
</style>

<!-- An app's parts and its overlays alike. Its dialogs and menus open outside it (D-168), where Vuetify starts their
     defaults again from Mercbot's own (a dialog is a root of its defaults), so the defaults above never reach them; the
     app's theme does, as the overlay's class, and these rules come with it. -->
<style>
/* Icon buttons are circles at every corner choice (docs/ui-style.md, section 6): the look's corners are for buttons
   with words. */
:is(.app-theme, .v-overlay[class*="v-theme--app-"]) .v-btn--icon {
  border-radius: 50%;
}
/* A dialog's fields and buttons with words take the look's corners, as the page's do. */
.v-overlay[class*="v-theme--app-"] .v-field {
  border-radius: var(--v-app-corner);
}
.v-overlay[class*="v-theme--app-"] .v-btn:not(.v-btn--icon) {
  border-radius: var(--v-app-corner);
}
/* Words in an app's menus and choices wrap and are never cut short (D-279): a choice field's options, a link's picks, a
   board card's Move, a quick add's suggestions and a list's ⋮ menu, and the option chosen in its field. Vuetify's own
   layer draws each on one line ending in "…"; this plain rule wins over any layer, here and in the app's overlays. */
:is(.app-theme, .v-overlay[class*="v-theme--app-"]) :is(.v-list-item-title, .v-list-item-subtitle, .v-select__selection-text) {
  white-space: normal;
  text-overflow: clip;
  -webkit-line-clamp: unset;
  line-clamp: none;
  overflow-wrap: anywhere;
}
/* The focus ring (docs/ui-style.md, section 10) on every control, over Vuetify's 10% focus layer: 2px off the
   control, and inside a list's row, whose list would clip it. */
:is(.app-theme, .v-overlay[class*="v-theme--app-"]) :is(.v-btn, .v-chip, a, button):focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}
:is(.app-theme, .v-overlay[class*="v-theme--app-"]) .v-selection-control--focus-visible .v-selection-control__input {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}
:is(.app-theme, .v-overlay[class*="v-theme--app-"]) .v-list-item:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: -2px;
}
/* Material 3's switch (WCAG 1.4.11's 3:1 for a control's edge): its track at full strength, its colour changing in
   200ms; off, the track surface-container-highest with a 2dp outline-coloured border and the handle (16dp) the outline's
   colour, so an off switch reads on any surface; on, the track the app's primary and the handle on-primary. */
:is(.app-theme, .v-overlay[class*="v-theme--app-"]) .v-switch--inset .v-switch__track {
  opacity: 1;
  transition: background-color 200ms cubic-bezier(0.2, 0, 0, 1), box-shadow 200ms cubic-bezier(0.2, 0, 0, 1);
}
:is(.app-theme, .v-overlay[class*="v-theme--app-"]) .v-switch--inset .v-selection-control:not(.v-selection-control--dirty) .v-switch__track {
  background-color: rgb(var(--v-theme-surface-container-highest));
  box-shadow: inset 0 0 0 2px rgb(var(--v-theme-outline));
}
:is(.app-theme, .v-overlay[class*="v-theme--app-"]) .v-switch--inset .v-selection-control:not(.v-selection-control--dirty) .v-switch__thumb {
  background-color: rgb(var(--v-theme-outline));
}
:is(.app-theme, .v-overlay[class*="v-theme--app-"]) .v-switch--inset .v-selection-control--dirty .v-switch__thumb {
  background-color: rgb(var(--v-theme-on-primary));
}
@media (prefers-reduced-motion: reduce) {
  :is(.app-theme, .v-overlay[class*="v-theme--app-"]) .v-switch--inset .v-switch__track {
    transition: none;
  }
}
</style>
