<script setup>
import { computed } from "vue";
import MercbotAccountMenu from "./MercbotAccountMenu.vue";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotChatAvatar from "./MercbotChatAvatar.vue";
import MercbotChatList from "./MercbotChatList.vue";
import { buildRailModel } from "./chatDirectory.js";
import { chatTitle } from "./chatView.js";
import { initialsOf } from "./messageAuthors.js";
import MercbotHomeSwitcher from "./MercbotHomeSwitcher.vue";
import MercbotAppsEntry from "../apps/MercbotAppsEntry.vue";
import { useRouter } from "vue-router";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { usePinnedApps } from "../apps/usePinnedApps.js";
import MercbotFilesEntry from "../files/MercbotFilesEntry.vue";
import MercbotIconButton from "./MercbotIconButton.vue";
import MercbotTooltip from "./MercbotTooltip.vue";
import { emitResizeDrag } from "./pointerDrag.js";

// Sidebar shell (plan 4.1): expanded, its top row the home switcher with Search, then the BotApp Center and Home files rows,
// above Rooms, People and Bots (MercbotChatList, each section with its own +); or the compact rail of faces.
const props = defineProps({
  model: { type: Object, required: true },
  sections: { type: Array, required: true },
  currentChatId: { type: String, default: "" },
  me: { type: String, default: "" },
  manages: { type: Boolean, default: false },
  compact: { type: Boolean, default: false },
  width: { type: Number, required: true },
  hints: { type: Object, default: () => ({}) },
  switchHighlightId: { type: String, default: "" },
  drafts: { type: Object, default: () => ({}) },
  moods: { type: Object, default: () => ({}) },
  hiddenExpanded: { type: Boolean, default: false },
  archivedExpanded: { type: Boolean, default: false },
  editingSectionId: { type: String, default: "" },
  folded: { type: Object, default: () => ({}) },
  peopleActions: { type: Array, default: () => [] },
  homeName: { type: String, default: "" },
  displayName: { type: String, required: true },
  initials: { type: String, required: true },
  // The person's own picture, shown on the account button in place of their initials ("" when they have none).
  picture: { type: String, default: "" }
});
const emit = defineEmits(["select", "command", "search", "new-chat", "new-bot", "open-member", "connect-apps", "skills", "resize"]);
// The rail's faces: pinned chats, rooms, people and bots, each a chat row or a person's or bot's entry (chatDirectory.js).
const rail = computed(() => buildRailModel(props.model));
const railName = (item) => (item.entry === "bot" ? item.bot.name : item.entry === "person" ? item.person.name : chatTitle(item, props.me));
// A button's name is all a screen reader reads of it, so a face with news says so there, not only in its dot.
const railLabel = (item) => `${railName(item)}${item.unread ? ", unread" : ""}`;

// The footer: the account's avatar, a square Skills button and a wide Connect apps pill with its name and app icons,
// always: a name shown only on hover is never seen on a touch screen (UX pass). The name always shows whole: the icons
// leave when the pill is too narrow for both (D-242). The account's name is in its menu.
const appsWide = true;
const appIcons = ["$calendarToday", "$mail", "$description"];
// The person's pinned apps, the list's Apps section above People (the person, 28 Nov: not in the top row, which keeps
// the home's name its room).
// The apps whose bot the person talks to join it (D-147).
const { pinned: pinnedApps, open: openApp, press: pressApp, letGo: letGoApp } = usePinnedApps({ appChats: () => props.model.appChats || [] });
// The Apps heading's + goes to BotApp Center's Get BotApps (D-202).
const router = useRouter();
const paths = usePaths();

</script>

<template>
  <nav class="mb-sidebar" :class="{ 'mb-sidebar--rail': compact }" :style="{ width: `${width}px` }" aria-label="Chats">
    <div v-if="!compact" class="mb-sidebar__actions">
      <div class="mb-sidebar__home"><MercbotHomeSwitcher /></div>
      <MercbotIconButton icon="$search" label="Search" tone="bare" @click="emit('search')" />
    </div>
    <ul v-if="!compact" class="mb-sidebar__places" aria-label="Places">
      <li><MercbotAppsEntry row /></li>
      <li><MercbotFilesEntry row /></li>
    </ul>
    <template v-else>
      <div class="mb-sidebar__rail-top">
        <MercbotHomeSwitcher rail />
      </div>
      <div class="mb-sidebar__rail-entries">
        <MercbotAppsEntry rail />
        <MercbotFilesEntry rail />
      </div>
    </template>

    <div class="mb-sidebar__bots">
      <MercbotChatList
        v-if="!compact"
        :model="model"
        :sections="sections"
        :current-chat-id="currentChatId"
        :me="me"
        :manages="manages"
        :hints="hints"
        :switch-highlight-id="switchHighlightId"
        :drafts="drafts"
        :moods="moods"
        :hidden-expanded="hiddenExpanded"
        :archived-expanded="archivedExpanded"
        :editing-section-id="editingSectionId"
        :folded="folded"
        :people-actions="peopleActions"
        :home-name="homeName"
        :apps="pinnedApps"
        @open-app="openApp"
        @press-app="pressApp"
        @let-go-app="letGoApp"
        @get-apps="router.push({ path: paths.page('/apps'), query: { tab: 'templates' } })"
        @select="emit('select', $event)"
        @command="emit('command', $event)"
        @new-room="emit('new-chat')"
        @add-bots="emit('new-bot')"
        @open-member="emit('open-member', $event)"
      />
      <ul v-else class="mb-rail-list">
        <template v-for="(group, groupIndex) in rail" :key="groupIndex">
          <li v-if="groupIndex > 0" class="mb-rail-list__divider" aria-hidden="true" />
          <li v-for="item in group" :key="item.id">
            <button
              type="button"
              class="mb-bot"
              :class="{ 'mb-bot--selected': item.id === currentChatId, 'mb-bot--switching': item.id === switchHighlightId, 'mb-bot--faded': item.visiting }"
              :aria-current="item.id === currentChatId ? 'page' : undefined"
              :aria-label="railLabel(item)"
              @click="emit('select', item.id)"
            >
              <MercbotAvatar v-if="item.entry === 'bot'" :bot="item.bot" :size="36" :state="(item.chat && moods[item.chat.id]) || 'idle'" />
              <span v-else-if="item.entry === 'person'" class="mb-bot__initials" aria-hidden="true">{{ initialsOf(item.person.name) }}</span>
              <MercbotChatAvatar v-else :chat="item" :me="me" :size="36" :state="moods[item.id] || 'idle'" />
              <span v-if="item.unread" class="mb-bot__unread" aria-hidden="true" />
              <kbd v-if="hints[item.id]" class="mb-bot__hint">{{ hints[item.id] }}</kbd>
            </button>
          </li>
        </template>
        <!-- The home's people and bots on their way (model.members): their faces' shape, as the list's rows have. -->
        <li v-if="model.members === 'loading'" class="mb-rail-list__loading" aria-busy="true" aria-label="Loading people and bots">
          <v-skeleton-loader v-for="index in 2" :key="index" type="avatar" class="mb-rail-list__skeleton" />
        </li>
      </ul>
    </div>

    <div v-if="!compact" class="mb-sidebar__bottom">
      <MercbotAccountMenu
        :display-name="displayName"
        :initials="initials"
        :picture="picture"
        :collapsed="appsWide"
        @shortcuts="emit('command', { name: 'openShortcuts' })"
        @about="emit('command', { name: 'openAbout' })"
        @settings="emit('command', { name: 'openSettings' })"
        @usage="emit('command', { name: 'openUsage' })"
      />
      <MercbotTooltip text="Skills">
        <template #default="{ props: tooltipProps }">
          <button v-bind="tooltipProps" type="button" class="mb-apps mb-apps--square" aria-label="Skills" @click="emit('skills')">
            <v-icon icon="$menuBook" size="16" />
          </button>
        </template>
      </MercbotTooltip>
      <MercbotTooltip text="Connect apps">
        <template #default="{ props: tooltipProps }">
          <button
            v-bind="tooltipProps"
            type="button"
            class="mb-apps"
            :class="appsWide ? 'mb-apps--named' : 'mb-apps--square'"
            aria-label="Connect apps"
            @click="emit('connect-apps')"
          >
            <template v-if="appsWide">
              <span class="mb-apps__label">Connect apps</span>
              <span class="mb-apps__icons">
                <v-icon v-for="icon in appIcons" :key="icon" :icon="icon" size="12" />
              </span>
            </template>
            <v-icon v-else icon="$dashboardCustomize" size="16" />
          </button>
        </template>
      </MercbotTooltip>
    </div>

    <!-- The rail's Skills and Connect apps, in the full sidebar's order. -->
    <div v-else class="mb-sidebar__rail-bottom">
      <MercbotIconButton
        icon="$menuBook"
        label="Skills"
        tone="bare"
        size="small"
        @click="emit('skills')"
      />
      <MercbotIconButton
        icon="$dashboardCustomize"
        label="Connect apps"
        tone="bare"
        size="small"
        @click="emit('connect-apps')"
      />
      <MercbotAccountMenu
        :display-name="displayName"
        :initials="initials"
        :picture="picture"
        :expandable="false"
        rail
        @shortcuts="emit('command', { name: 'openShortcuts' })"
        @about="emit('command', { name: 'openAbout' })"
        @settings="emit('command', { name: 'openSettings' })"
        @usage="emit('command', { name: 'openUsage' })"
      />
    </div>

    <div
      v-if="!compact"
      class="mb-sidebar__resize"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      @pointerdown.prevent="emitResizeDrag($event, emit)"
    />
  </nav>
</template>

<style scoped>
.mb-sidebar {
  position: relative;
  display: flex;
  flex: none;
  flex-direction: column;
  height: 100%;
  border-right: 1px solid rgb(var(--v-theme-outline-variant));
  background: rgb(var(--v-theme-surface-container-low));
}

.mb-sidebar__actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 2px;
  padding: 12px 12px 0 10px;
}

/* The home switcher takes the room left of Search (D-36). */
.mb-sidebar__home {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  margin-right: auto;
}

/* BotApp Center and Home files: always in view, above the scrolling chats. */
.mb-sidebar__places {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 10px 12px 0;
  list-style: none;
}

.mb-sidebar__rail-top {
  position: absolute;
  top: 12px;
  left: 0;
  right: 0;
  display: flex;
  justify-content: center;
  z-index: 1;
}

/* The rail's BotApp Center and Home files, in the full sidebar's order, under the home switcher. */
.mb-sidebar__rail-entries {
  padding-top: 52px;
}

/* One scroll region between the top row and the account row, fading at its edges. */
.mb-sidebar__bots {
  flex: 1;
  overflow-y: auto;
  padding: 14px 0 24px;
  mask-image: linear-gradient(transparent, black 22px, black calc(100% - 24px), transparent);
}

.mb-sidebar--rail .mb-sidebar__bots {
  padding: 8px 16px 24px;
}

.mb-rail-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.mb-rail-list__divider {
  height: 1px;
  margin: 4px 8px 8px;
  background: rgb(var(--v-theme-outline-variant));
}

.mb-rail-list__skeleton {
  width: 54px;
  height: 54px;
  margin-bottom: 4px;
  background: transparent;
}

.mb-rail-list__skeleton :deep(.v-skeleton-loader__avatar) {
  width: 36px;
  min-width: 36px;
  height: 36px;
  min-height: 36px;
  margin: 9px;
}

.mb-bot {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 54px;
  height: 54px;
  margin-bottom: 4px;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: transparent;
  font: inherit;
  color: rgb(var(--v-theme-on-surface));
  cursor: pointer;
}

/* A public room the person isn't in yet. */
.mb-bot--faded {
  opacity: 0.6;
}

.mb-bot__initials {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: rgb(var(--v-theme-surface-container-highest));
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 13px;
  font-weight: 700;
}

.mb-bot--switching {
  outline: 2px solid rgb(var(--v-theme-on-surface));
  outline-offset: -2px;
}

.mb-bot__unread {
  position: absolute;
  right: 8px;
  bottom: 8px;
  width: 10px;
  height: 10px;
  border: 2px solid rgb(var(--v-theme-surface-container-low));
  border-radius: 50%;
  background: rgb(var(--v-theme-link));
}

.mb-bot:hover {
  background: rgb(var(--v-theme-surface-container-high));
}

.mb-bot--selected,
.mb-bot--selected:hover {
  background: rgb(var(--v-theme-secondary-container));
}

.mb-bot:focus-visible,
.mb-apps:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-bot__hint {
  position: absolute;
  top: 2px;
  right: 2px;
  min-width: 16px;
  padding: 0 4px;
  border-radius: 4px;
  background: rgb(var(--v-theme-surface));
  box-shadow: 0 0 0 1px rgb(var(--v-theme-outline-variant));
  font: 600 10px/16px var(--v-font-body);
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-sidebar__bottom {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 16px 16px;
}

.mb-apps {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-width: 0;
  height: 34px;
  padding: 0 12px;
  font: inherit;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 17px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  cursor: pointer;
}

.mb-apps:hover {
  border-color: rgb(var(--v-theme-outline-variant));
  background: rgb(var(--v-theme-surface-container-high));
}

.mb-apps--square {
  flex: none;
  width: 34px;
  margin-left: auto;
  padding: 0;
  border-radius: 9px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-apps--square + .mb-apps--square {
  margin-left: 0;
}

/* Connect apps measures itself, so its icons leave before its name is cut (at the default sidebar width). */
.mb-apps--named {
  container-type: inline-size;
}

.mb-apps__label {
  flex: none;
  font-size: 15px;
  white-space: nowrap;
}

.mb-apps__icons {
  display: inline-flex;
  gap: 2px;
  color: rgb(var(--v-theme-on-surface-variant));
}

@container (max-width: 160px) {
  .mb-apps__icons {
    display: none;
  }
}

.mb-sidebar__rail-bottom {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding-bottom: 16px;
}

.mb-sidebar__rail-bottom > :last-child {
  margin-top: 6px;
}

.mb-sidebar__resize {
  position: absolute;
  top: 0;
  right: -4px;
  bottom: 0;
  z-index: 2;
  width: 7px;
  cursor: col-resize;
  touch-action: none;
}
</style>
