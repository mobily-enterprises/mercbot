<script setup>
import { computed, defineAsyncComponent, ref, watch } from "vue";
import extensions from "./extensions.js";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotMenu from "./MercbotMenu.vue";
import MercbotMenuArt from "./MercbotMenuArt.vue";
import MercbotPill from "./MercbotPill.vue";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { helpFor, listedSections } from "./settingsSections.js";
import { SETTINGS_CARD_TITLE, askAddedSections, settingsStack, settingsTiles } from "./settingsCards.js";
import { usePhone } from "./usePhone.js";

// Each section loads the first time it shows, as in Classic's Settings (Speed pass).
const MercbotSettingsGeneral = defineAsyncComponent(() => import("./MercbotSettingsGeneral.vue"));
const MercbotSettingsAbout = defineAsyncComponent(() => import("./MercbotSettingsAbout.vue"));
const MercbotSettingsCommonKnowledge = defineAsyncComponent(() => import("./MercbotSettingsCommonKnowledge.vue"));
const MercbotSettingsComputer = defineAsyncComponent(() => import("./MercbotSettingsComputer.vue"));
const MercbotSettingsFiles = defineAsyncComponent(() => import("./MercbotSettingsFiles.vue"));
const MercbotSettingsLink = defineAsyncComponent(() => import("./MercbotSettingsLink.vue"));
const MercbotSettingsMainBot = defineAsyncComponent(() => import("./MercbotSettingsMainBot.vue"));
const MercbotSettingsTemplates = defineAsyncComponent(() => import("./MercbotSettingsTemplates.vue"));
const MercbotSettingsPermissions = defineAsyncComponent(() => import("./MercbotSettingsPermissions.vue"));
const MercbotSettingsRecurringTasks = defineAsyncComponent(() => import("./MercbotSettingsRecurringTasks.vue"));
const MercbotSettingsUsage = defineAsyncComponent(() => import("./MercbotSettingsUsage.vue"));
const MercbotSettingsVault = defineAsyncComponent(() => import("./MercbotSettingsVault.vue"));

// Settings in amazing mode (D-322, plan item 33; settingsCards.js): a card in the chat of drawn tiles, one for each section
// the person may use, and each section, tapped, its own card under it, the same component Classic's Settings dialog
// shows. The two stack, never deeper: the Settings card stays above, dimmed and a little smaller, and another tile
// replaces the section open. On a phone the section's card has a back chip naming Settings. Closing the section's card
// goes back to the tiles; closing the Settings card closes both. The shell drives it as it drives Classic's dialog: the
// same open and section (useShellDialogs.js, so ?settings=<section> opens that section's card), the same props and the
// same events, each section's `failure` and `notify` passed on as Classic passes them.
const open = defineModel({ type: Boolean, default: false });
const section = defineModel("section", { type: String, default: "" });
const props = defineProps({
  theme: { type: String, default: "system" },
  displayName: { type: String, default: "" },
  initials: { type: String, default: "" },
  me: { type: String, default: "" },
  manages: { type: Boolean, default: false },
  homeName: { type: String, default: "" },
  taskBot: { type: String, default: "" },
  taskChat: { type: String, default: "" }
});
const emit = defineEmits(["theme", "failure", "notify", "connect", "bots-changed", "open-chat", "open-app", "edit-routine"]);
const phone = usePhone();

// The sections a copy built on Mercbot adds for some people, each asked once as Settings first opens (settingsCards.js).
const shown = ref(new Set());
const asked = new Set();
watch(open, (value) => {
  if (value) askAddedSections(extensions.settingsSections, asked, (added) => { shown.value = new Set([...shown.value, added]); });
}, { immediate: true });
const sections = computed(() => listedSections(extensions.settingsSections, shown.value, props.manages));
const tiles = computed(() => settingsTiles(sections.value, section.value));
const stack = computed(() => settingsStack({ open: open.value, section: section.value, sections: sections.value, phone: phone.value }));
const current = computed(() => (stack.value.beneath ? sections.value.find((entry) => entry.value === stack.value.top.value) : null));

// The section's help, a tab of its own, as in Classic's Settings.
const paths = usePaths();
const helpLink = computed(() => {
  const [page, heading] = helpFor(current.value?.value || "").split("#");
  return `${paths.page(`/${page}`, { surface: "help" })}${heading ? `#${heading}` : ""}`;
});

// The Vault's New item, for the home's owners and admins (D-263), at the top of its card: which dialog the Vault opens,
// or to import a CSV file.
const vaultCreate = ref("");

// The open section's component, its props and its listeners, as Classic's Settings binds each one: every event passed
// on with all it says (Permissions' and Recurring tasks' notify carry an action too).
const pass = (name) => (...said) => emit(name, ...said);
const told = { onFailure: pass("failure"), onNotify: pass("notify") };
const part = computed(() => {
  const entry = current.value;
  if (!entry) return null;
  if (entry.component) return { is: entry.component, bound: told };
  const own = {
    general: () => ({ is: MercbotSettingsGeneral, bound: { theme: props.theme, displayName: props.displayName, initials: props.initials, onTheme: pass("theme"), ...told } }),
    computer: () => ({ is: MercbotSettingsComputer, bound: told }),
    permissions: () => ({ is: MercbotSettingsPermissions, bound: told }),
    files: () => ({ is: MercbotSettingsFiles, bound: { ...told, onConnect: pass("connect") } }),
    templates: () => ({ is: MercbotSettingsTemplates, bound: told }),
    "main-bot": () => ({ is: MercbotSettingsMainBot, bound: { manages: props.manages, ...told, onChanged: () => emit("bots-changed") } }),
    "common-knowledge": () => ({ is: MercbotSettingsCommonKnowledge, bound: told }),
    "recurring-tasks": () => ({
      is: MercbotSettingsRecurringTasks,
      bound: { bot: props.taskBot, chat: props.taskChat, ...told, onOpenChat: pass("open-chat"), onEditRoutine: pass("edit-routine"), onOpenApp: pass("open-app") }
    }),
    vault: () => ({
      is: MercbotSettingsVault,
      bound: { create: vaultCreate.value, "onUpdate:create": (kind) => { vaultCreate.value = kind; }, manages: props.manages, homeName: props.homeName, onFailure: pass("failure") }
    }),
    usage: () => ({ is: MercbotSettingsUsage, bound: told }),
    link: () => ({ is: MercbotSettingsLink, bound: told })
  };
  return (own[entry.value] || (() => ({ is: MercbotSettingsAbout, bound: { onNotify: pass("notify") } })))();
});

const closeSection = () => { section.value = ""; };
</script>

<template>
  <MercbotDialogFrame
    :open="stack.cards.length > 0"
    :title="SETTINGS_CARD_TITLE"
    :width="560"
    intro="Here are your settings. Tap one to open it."
    :frame="{ class: ['mb-settings-cards', { 'mb-settings-cards--beneath': stack.beneath }], 'data-testid': 'settings-card' }"
    @close="open = false"
  >
    <nav class="mb-settings-cards__tiles" aria-label="Settings sections">
      <button
        v-for="tile in tiles"
        :key="tile.value"
        type="button"
        class="mb-settings-cards__tile"
        :class="{ 'mb-settings-cards__tile--open': tile.open }"
        :aria-current="tile.open ? 'true' : undefined"
        @click="section = tile.value"
      >
        <component :is="tile.drawing" v-if="tile.drawing" />
        <MercbotMenuArt v-else :kind="tile.art" />
        <span class="mb-settings-cards__name">{{ tile.title }}</span>
      </button>
    </nav>
  </MercbotDialogFrame>
  <MercbotDialogFrame
    :open="Boolean(part)"
    :title="current?.title || ''"
    :width="720"
    :frame="{ class: ['mb-settings-cards', 'mb-settings-cards__section'], 'data-testid': 'settings-section-card' }"
    @close="closeSection"
  >
    <div class="mb-settings-cards__tools">
      <button v-if="stack.back" type="button" class="mb-settings-cards__back" :aria-label="`Back to ${stack.back}`" @click="closeSection">
        <v-icon icon="$arrowBack" size="16" />{{ stack.back }}
      </button>
      <a :href="helpLink" target="_blank" rel="noopener" class="mb-settings-cards__help" :aria-label="`Help with ${current?.title || 'Settings'}`">
        <v-icon icon="$help" size="16" />Help
      </a>
      <MercbotMenu v-if="current?.value === 'vault' && !current.component && manages" location="bottom end" :offset="4">
        <template #activator="{ props: newProps }">
          <MercbotPill v-bind="newProps" tone="dark">New item <v-icon icon="$expand" size="14" /></MercbotPill>
        </template>
        <template #default="{ menu }">
          <v-list v-bind="menu" density="compact" class="py-1" width="200">
            <v-list-item role="menuitem" min-height="32" class="px-3" @click="vaultCreate = 'login'"><span class="mb-settings-cards__menu">Login</span></v-list-item>
            <v-list-item role="menuitem" min-height="32" class="px-3" @click="vaultCreate = 'card'"><span class="mb-settings-cards__menu">Card</span></v-list-item>
            <v-list-item role="menuitem" min-height="32" class="px-3" @click="vaultCreate = 'secret'"><span class="mb-settings-cards__menu">Secret</span></v-list-item>
            <v-list-item role="menuitem" min-height="32" class="px-3" @click="vaultCreate = 'contact'"><span class="mb-settings-cards__menu">Contact info</span></v-list-item>
            <v-divider class="my-1" />
            <v-list-item role="menuitem" min-height="32" class="px-3" @click="vaultCreate = 'import'"><span class="mb-settings-cards__menu">Import from a CSV file</span></v-list-item>
          </v-list>
        </template>
      </MercbotMenu>
    </div>
    <div class="mb-settings-cards__content" :class="{ 'mb-settings-cards__content--phone': phone }">
      <component :is="part.is" v-if="part" v-bind="part.bound" />
    </div>
  </MercbotDialogFrame>
</template>

<style scoped>
/* The tiles: big, drawn, as many to a row as the card holds, each at least 88px for a finger (plan ground rules). */
.mb-settings-cards__tiles {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
  gap: 8px;
}

.mb-settings-cards__tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  min-height: 112px;
  padding: 10px 4px 8px;
  border: 0;
  border-radius: 16px;
  background: transparent;
  color: rgb(var(--v-theme-on-surface));
  font: inherit;
  cursor: pointer;
}

.mb-settings-cards__tile:hover {
  background: rgb(var(--v-theme-surface-container-high));
}

.mb-settings-cards__tile:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: -2px;
}

.mb-settings-cards__tile--open,
.mb-settings-cards__tile--open:hover {
  background: rgb(var(--v-theme-secondary-container));
  color: rgb(var(--v-theme-on-secondary-container));
}

.mb-settings-cards__name {
  font-size: 13px;
  line-height: 16px;
  text-align: center;
}

/* Over the section: back to Settings (a phone's), its help, and the Vault's New item. */
.mb-settings-cards__tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}

.mb-settings-cards__back,
.mb-settings-cards__help {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 44px;
  padding: 0 12px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 8px;
  background: transparent;
  color: rgb(var(--v-theme-on-surface-variant));
  font: inherit;
  font-size: 13px;
  text-decoration: none;
  cursor: pointer;
}

.mb-settings-cards__help {
  margin-right: auto;
  border-color: transparent;
}

.mb-settings-cards__back:focus-visible,
.mb-settings-cards__help:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-settings-cards__menu {
  font-size: 13px;
}

/* On a phone a row's control goes under its words, as in Classic's Settings there. */
.mb-settings-cards__content--phone :deep(.mb-set-row) {
  flex-wrap: wrap;
}

.mb-settings-cards__content--phone :deep(.mb-set-row__text) {
  flex-basis: 100%;
}
</style>

<style>
/* The Settings card under a section's (P2's stacking rule): drawn at 92% and dimmed to 92%, still there to choose another
   section from. The frame's own element, outside this component's scope. Transform and opacity only, at the small
   move's time (morph.js MOTION.small); a fade alone with reduced motion. */
.mb-settings-cards {
  transform-origin: top center;
  transition: transform 200ms cubic-bezier(0.4, 0, 0.2, 1), opacity 200ms cubic-bezier(0.4, 0, 0.2, 1);
}

.mb-settings-cards--beneath {
  transform: scale(0.92);
  opacity: 0.92;
}

@media (prefers-reduced-motion: reduce) {
  .mb-settings-cards {
    transition: opacity 120ms linear;
  }

  .mb-settings-cards--beneath {
    transform: none;
  }
}
</style>
