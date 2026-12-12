<script setup>
import { computed, defineAsyncComponent, ref, watch } from "vue";
import { useOpenApp } from "../apps/useOpenApps.js";
import extensions from "./extensions.js";
import MercbotSettingsGeneral from "./MercbotSettingsGeneral.vue";
import MercbotIconButton from "./MercbotIconButton.vue";
import MercbotMenu from "./MercbotMenu.vue";
import MercbotPill from "./MercbotPill.vue";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { helpFor, listedSections } from "./settingsSections.js";
import { useReturnFocus } from "./useReturnFocus.js";
import { usePhone } from "./usePhone.js";

// General, the first section, comes with it; each other section loads the first time it shows (Speed pass).
const MercbotSettingsAbout = defineAsyncComponent(() => import("./MercbotSettingsAbout.vue"));
const MercbotSettingsCommonKnowledge = defineAsyncComponent(() => import("./MercbotSettingsCommonKnowledge.vue"));
const MercbotSettingsComputer = defineAsyncComponent(() => import("./MercbotSettingsComputer.vue"));
const MercbotSettingsFiles = defineAsyncComponent(() => import("./MercbotSettingsFiles.vue"));
const MercbotSettingsLink = defineAsyncComponent(() => import("./MercbotSettingsLink.vue"));
const MercbotSettingsMainBot = defineAsyncComponent(() => import("./MercbotSettingsMainBot.vue"));
const MercbotSettingsNotifications = defineAsyncComponent(() => import("./MercbotSettingsNotifications.vue"));
const MercbotSettingsTemplates = defineAsyncComponent(() => import("./MercbotSettingsTemplates.vue"));
const MercbotSettingsPermissions = defineAsyncComponent(() => import("./MercbotSettingsPermissions.vue"));
const MercbotSettingsRecurringTasks = defineAsyncComponent(() => import("./MercbotSettingsRecurringTasks.vue"));
const MercbotSettingsUsage = defineAsyncComponent(() => import("./MercbotSettingsUsage.vue"));
const MercbotSettingsVault = defineAsyncComponent(() => import("./MercbotSettingsVault.vue"));

// Settings: a window over the app with a section list on the left and the
// chosen section's cards on the right. Every control applies at once; ×, Escape or a click
// outside closes it.
// On a phone it fills the screen and shows one thing at a time: the chosen section, with All settings back to the list
// of sections (D-36 UX bar).
// Opened without a section (`section` ""), it shows All settings, its main screen (the owner, 7 Dec): on a phone the list
// alone, under a bar with Close settings; on a computer the list with none chosen, beside a line saying to choose one,
// as Material 3's list-detail leaves its detail pane until an item is chosen, so both widths land on the same list.
const phone = usePhone();
const open = defineModel({ type: Boolean, default: false });
useReturnFocus(open);
// The sections a copy built on Mercbot adds (extensions.js): each one not for everyone is asked whether the person sees
// it once, the first time Settings opens; one whose answer failed is asked again the next time. One with the `value` of
// a section of Mercbot's own shows its component in that section's place.
const shown = ref(new Set());
const asked = new Set();
watch(
  open,
  (value) => {
    if (!value) return;
    for (const entry of extensions.settingsSections) {
      if (!entry.visible || asked.has(entry.value)) continue;
      asked.add(entry.value);
      entry.visible().then(
        (yes) => {
          if (yes) shown.value = new Set([...shown.value, entry.value]);
        },
        () => asked.delete(entry.value)
      );
    }
  },
  { immediate: true }
);
const sections = computed(() => listedSections(extensions.settingsSections, shown.value));

const section = defineModel("section", { type: String, default: "" });
defineProps({
  theme: { type: String, default: "system" },
  displayName: { type: String, default: "" },
  initials: { type: String, default: "" },
  // The person's id, whether they manage the home, and its name (the Vault's).
  me: { type: String, default: "" },
  manages: { type: Boolean, default: false },
  homeName: { type: String, default: "" },
  // The bot Recurring tasks opens filtered to (a bot's card's link), or none.
  taskBot: { type: String, default: "" }
});
// `bots-changed`: the home's main bot changed in Main bot and Builder. `open-chat` and `edit-routine`: a recurring
// task's chat or routine, which Settings closes for, as it does for a task's app, opened here.
const emit = defineEmits(["theme", "failure", "notify", "connect", "bots-changed", "open-chat", "edit-routine"]);
// A recurring task's app opens the one way an app opens (D-202): on its own screen, its icon in the bar.
const showApp = useOpenApp();
function openApp(slug) {
  open.value = false;
  showApp({ slug });
}
// The Vault's New item menu sits in the title row, for the home's owners and admins (D-263); it tells the Vault which dialog to open, or to
// import a CSV file.
const vaultCreate = ref("");
const newItemMenu = ref(null);
// A choice from New item, by click, Enter or Space. Vuetify gives the focus back only to a menu's activator outside every
// overlay, and New item is inside Settings', so the focus goes back to it here, before the dialog the choice opens notes
// where the focus was (useReturnFocus.js) and gives it back there as it closes. New item is found as the menu's opener
// (MercbotMenu.vue's `opener`): the activator's props carry Vuetify's own ref, which a ref of ours on the button would
// lose to.
function newVaultItem(kind) {
  newItemMenu.value?.opener()?.focus({ preventScroll: true });
  vaultCreate.value = kind;
}
// Vuetify's dialog moves the focus onto its frame as it finishes coming in, unless the focus is inside it already. A
// menu opened from Settings meanwhile (New item, a dropdown) is drawn outside that frame, so the row the keyboard had
// reached would lose the focus and Enter would choose nothing: Settings gives the focus back to the row, once Vuetify
// has moved it (it does so straight after telling Settings it has come in).
function keepMenuFocus() {
  const held = document.activeElement;
  if (!held?.closest(".v-menu")) return;
  queueMicrotask(() => {
    if (held.isConnected && document.activeElement !== held) held.focus({ preventScroll: true });
  });
}
// The section shown, or null for All settings.
const current = computed(() => sections.value.find((entry) => entry.value === section.value) || null);
// The section's help (All settings': the help's Settings page), a tab of its own, as the account menu's Help opens.
const paths = usePaths();
const helpLink = computed(() => {
  const [page, heading] = helpFor(current.value?.value || "").split("#");
  return `${paths.page(`/${page}`, { surface: "help" })}${heading ? `#${heading}` : ""}`;
});
</script>

<template>
  <v-dialog v-model="open" width="900" scrim="scrim" :opacity="0.5" :fullscreen="phone" aria-label="Settings" @after-enter="keepMenuFocus">
    <div class="mb-settings" :class="{ 'mb-settings--phone': phone }">
      <!-- A phone's All settings: Material 3's full-screen dialog bar, Close first, over the list. -->
      <div v-if="phone && !current" class="mb-settings__bar">
        <MercbotIconButton icon="$close" label="Close settings" tone="bare" :icon-size="18" @click="open = false" />
        <h2 class="mb-settings__title">All settings</h2>
      </div>
      <nav v-if="!phone || !current" class="mb-settings__nav" aria-label="Settings sections">
        <button
          v-for="entry in sections"
          :key="entry.value"
          type="button"
          class="mb-settings__nav-row"
          :class="{ 'mb-settings__nav-row--selected': section === entry.value }"
          :aria-current="section === entry.value ? 'page' : undefined"
          @click="section = entry.value"
        >
          <v-icon :icon="entry.icon" size="16" />
          {{ entry.title }}
        </button>
      </nav>
      <div v-if="!phone || current" class="mb-settings__main">
        <div class="mb-settings__head">
          <v-btn v-if="phone" variant="text" @click="section = ''">All settings</v-btn>
          <h2 class="mb-settings__title">{{ current ? current.title : "All settings" }}</h2>
          <a :href="helpLink" target="_blank" rel="noopener" class="mb-settings__help" :aria-label="`Help with ${current ? current.title : 'Settings'}`">
            <v-icon icon="$help" size="16" /><span class="mb-settings__help-words">Help</span>
          </a>
          <MercbotMenu v-if="section === 'vault' && current && !current.component && manages" ref="newItemMenu" location="bottom end" :offset="4">
            <template #activator="{ props: newProps }">
              <MercbotPill v-bind="newProps" tone="dark">New item <v-icon icon="$expand" size="14" /></MercbotPill>
            </template>
            <template #default="{ menu }">
              <v-list v-bind="menu" density="compact" class="py-1" width="200">
                <v-list-item role="menuitem" min-height="32" class="px-3" @click="newVaultItem('login')"><span class="mb-settings__menu">Login</span></v-list-item>
                <v-list-item role="menuitem" min-height="32" class="px-3" @click="newVaultItem('card')"><span class="mb-settings__menu">Card</span></v-list-item>
                <v-list-item role="menuitem" min-height="32" class="px-3" @click="newVaultItem('secret')"><span class="mb-settings__menu">Secret</span></v-list-item>
                <v-list-item role="menuitem" min-height="32" class="px-3" @click="newVaultItem('contact')"><span class="mb-settings__menu">Contact info</span></v-list-item>
                <v-divider class="my-1" />
                <v-list-item role="menuitem" min-height="32" class="px-3" @click="newVaultItem('import')"><span class="mb-settings__menu">Import from a CSV file</span></v-list-item>
              </v-list>
            </template>
          </MercbotMenu>
        </div>
        <span class="mb-settings__close"><MercbotIconButton icon="$close" label="Close settings" tone="bare" size="small" :icon-size="18" @click="open = false" /></span>
        <div class="mb-settings__content">
          <p v-if="!current" class="mb-settings__choose">Choose a section to see and change its settings.</p>
          <component :is="current.component" v-else-if="current.component" @failure="emit('failure', $event)" @notify="emit('notify', $event)" />
          <MercbotSettingsGeneral
            v-else-if="section === 'general'"
            :theme="theme"
            :display-name="displayName"
            :initials="initials"
            @theme="emit('theme', $event)"
            @failure="emit('failure', $event)"
            @notify="emit('notify', $event)"
          />
          <MercbotSettingsNotifications v-else-if="section === 'notifications'" @notify="emit('notify', $event)" />
          <MercbotSettingsComputer v-else-if="section === 'computer'" @failure="emit('failure', $event)" @notify="emit('notify', $event)" />
          <MercbotSettingsPermissions v-else-if="section === 'permissions'" @failure="emit('failure', $event)" @notify="(message, action) => emit('notify', message, action)" />
          <MercbotSettingsFiles v-else-if="section === 'files'" @failure="emit('failure', $event)" @notify="emit('notify', $event)" @connect="emit('connect', $event)" />
          <MercbotSettingsTemplates v-else-if="section === 'templates'" @failure="emit('failure', $event)" @notify="emit('notify', $event)" />
          <MercbotSettingsMainBot v-else-if="section === 'main-bot'" :manages="manages" @failure="emit('failure', $event)" @notify="emit('notify', $event)" @changed="emit('bots-changed')" />
          <MercbotSettingsCommonKnowledge v-else-if="section === 'common-knowledge'" @failure="emit('failure', $event)" @notify="emit('notify', $event)" />
          <MercbotSettingsRecurringTasks
            v-else-if="section === 'recurring-tasks'"
            :bot="taskBot"
            @failure="emit('failure', $event)"
            @notify="(message, action) => emit('notify', message, action)"
            @open-chat="emit('open-chat', $event)"
            @edit-routine="emit('edit-routine', $event)"
            @open-app="openApp"
          />
          <MercbotSettingsVault
            v-else-if="section === 'vault'"
            v-model:create="vaultCreate"
            :manages="manages"
            :home-name="homeName"
            @failure="emit('failure', $event)"
          />
          <MercbotSettingsUsage v-else-if="section === 'usage'" @failure="emit('failure', $event)" @notify="emit('notify', $event)" />
          <MercbotSettingsLink v-else-if="section === 'link'" @failure="emit('failure', $event)" @notify="emit('notify', $event)" />
          <MercbotSettingsAbout v-else @notify="emit('notify', $event)" />
        </div>
      </div>
    </div>
  </v-dialog>
</template>

<style scoped>
.mb-settings {
  display: flex;
  height: min(655px, calc(100vh - 48px));
  overflow: hidden;
  border-radius: 16px;
  background: rgb(var(--v-theme-background));
  color: rgb(var(--v-theme-on-surface));
}

.mb-settings__nav {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 2px;
  width: 198px;
  padding: 13px;
  border-right: 1px solid rgb(var(--v-theme-outline-variant));
}

/* A section's row grows to hold a name that wraps onto two lines ("Main bot and Builder"). */
.mb-settings__nav-row {
  display: flex;
  flex: none;
  align-items: center;
  gap: 10px;
  min-height: 32px;
  padding: 4px 10px;
  line-height: 16px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  font: inherit;
  font-size: 13px;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.mb-settings__nav-row:hover {
  background: rgb(var(--v-theme-surface-container-high));
}

.mb-settings__nav-row:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: -2px;
}

.mb-settings__nav-row--selected,
.mb-settings__nav-row--selected:hover {
  background: rgb(var(--v-theme-secondary-container));
  color: rgb(var(--v-theme-on-secondary-container));
}

.mb-settings__main {
  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.mb-settings__head {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  max-width: 740px;
  /* Its right side keeps clear of Close (14px in, 40px wide), so the Vault's New item never sits under it. */
  padding: 32px 64px 18px 40px;
}

.mb-settings__title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  line-height: 24px;
}

.mb-settings__menu {
  font-size: 13px;
}

/* The section's help, a quiet link beside its title. */
.mb-settings__help {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin: 0 auto 0 8px;
  padding: 2px 6px;
  border-radius: 8px;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 13px;
  text-decoration: none;
}

.mb-settings__help:hover {
  color: rgb(var(--v-theme-on-surface));
}

.mb-settings__help:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-settings__close {
  position: absolute;
  top: 14px;
  right: 14px;
}

.mb-settings__content {
  flex: 1;
  padding: 0 40px 24px;
  overflow-y: auto;
}

/* All settings on a computer: the detail pane's one line until a section is chosen. */
.mb-settings__choose {
  margin: 0;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
}

/* Phone: the whole screen, one column; a row's control goes under its words. All settings is its bar, Close first, over
   the list. */
.mb-settings--phone {
  flex-direction: column;
  height: 100%;
  border-radius: 0;
}

.mb-settings__bar {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
  min-height: 56px;
  padding: 0 16px 0 4px;
}

.mb-settings--phone .mb-settings__nav {
  flex: 1;
  width: auto;
  padding: 0 16px 16px;
  overflow-y: auto;
  border-right: 0;
}

.mb-settings--phone .mb-settings__nav-row {
  min-height: 44px;
  font-size: 15px;
}

/* A phone's header keeps clear of Close: Help is its icon (named "Help with …"), and what still doesn't fit goes onto
   a second line rather than under Close (the Vault's New item, at 390 px). */
.mb-settings--phone .mb-settings__head {
  flex-wrap: wrap;
  justify-content: flex-start;
  gap: 8px;
  padding: 18px 56px 14px 12px;
}

.mb-settings--phone .mb-settings__help-words {
  display: none;
}

.mb-settings--phone .mb-settings__main {
  min-height: 0;
}

.mb-settings--phone .mb-settings__content {
  padding: 0 16px 24px;
}

.mb-settings--phone :deep(.mb-set-row) {
  flex-wrap: wrap;
}

.mb-settings--phone :deep(.mb-set-row__text) {
  flex-basis: 100%;
}
</style>
