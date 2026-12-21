<script setup>
import { computed, nextTick, ref, watch } from "vue";
import MercbotChatRow from "./MercbotChatRow.vue";
import MercbotConfirmDialog from "./MercbotConfirmDialog.vue";
import MercbotContextMenu from "./MercbotContextMenu.vue";
import MercbotIconButton from "./MercbotIconButton.vue";
import MercbotSidebarRow from "./MercbotSidebarRow.vue";
import AppTile from "../apps/AppTile.vue";
import { leftLine } from "./archiveBot.js";
import { QUESTION_COMMANDS, chatMenuItems, chatQuestion, sectionMenuItems } from "./chatMenus.js";
import { chatTitle, isDirect, kindIcon, kindLabel, previewLine, waitingTaskOf } from "./chatView.js";
import { useChatDrag } from "./useChatDrag.js";
import { typingLine, typingNames } from "./useChatTyping.js";

// The expanded sidebar's list (D-112, plan 4.1): the chats with people and bots the person pinned, at the top as rows
// with a pin mark (D-189), then Rooms (the home's everyone chat its first row, D-135, then the pinned rooms, D-207),
// People and Bots, each folding by its title and with
// its + (New room; a copy's Invite people, extensions.js peopleActions; Add bots), then hidden and archived rooms. Rows
// are one line (MercbotChatRow, MercbotSidebarRow), each handed what it shows, so a hover, a bot's mood or a chat opened
// draws again only the rows it changes, never every row (Speed pass): a room shows its members' faces, its name, and a globe or a lock; a
// person their initials and name; a bot its live face, name and template's name. Rooms the person isn't in are faded,
// under "N more public rooms" when there are more than three; past seven, people and bots neither added nor talked with
// lately go under "N more". Menus, drag and drop for rooms and pinned chats. Every change is emitted as a command for the
// shell to carry out.
const props = defineProps({
  model: { type: Object, required: true },
  sections: { type: Array, required: true },
  currentChatId: { type: String, default: "" },
  me: { type: String, default: "" },
  manages: { type: Boolean, default: false },
  hints: { type: Object, default: () => ({}) },
  switchHighlightId: { type: String, default: "" },
  drafts: { type: Object, default: () => ({}) },
  moods: { type: Object, default: () => ({}) },
  hiddenExpanded: { type: Boolean, default: false },
  archivedExpanded: { type: Boolean, default: false },
  editingSectionId: { type: String, default: "" },
  // Rooms, People and Bots each folded ({ rooms, people, bots }).
  folded: { type: Object, default: () => ({}) },
  // People's +, when a copy built on Mercbot gives one (extensions.js peopleActions) and the person may use it.
  peopleActions: { type: Array, default: () => [] },
  // The home's apps as the section shows them: its pinned apps, then its other live apps and the apps whose bot the
  // person talks to (usePinnedApps' sidebarApps and shownApps), each { id, name, icon, color, picture, selected, unread,
  // opensChat }: their own section, above People. `moreApps` how many more the home has, under "N more", which opens
  // BotApp Center; `canGetApps` whether the person may install apps (the home's owners and admins), who alone get its +.
  apps: { type: Array, default: () => [] },
  moreApps: { type: Number, default: 0 },
  canGetApps: { type: Boolean, default: false },
  // Why the home's apps couldn't be read (the server's words), said in the section with Try again ("retry-apps").
  appsProblem: { type: String, default: "" },
  homeName: { type: String, default: "" }
});
const emit = defineEmits(["select", "command", "new-room", "add-bots", "open-member", "open-app", "press-app", "let-go-app", "get-apps", "more-apps", "retry-apps"]);

const command = (name, args = {}) => emit("command", { name, args });
const titleOf = (chat) => chatTitle(chat, props.me);

// Context menu at the pointer.
const menu = ref({ open: false, target: [0, 0], items: [] });
const hoveredChatId = ref("");

// A chat's face shows its bot's mood; an idle bot glances at the pointer.
function moodOf(chat) {
  const mood = props.moods[chat.id] || "idle";
  return mood === "idle" && hoveredChatId.value === chat.id ? "hover" : mood;
}

// Archive, Leave and Delete ask first: { action, chat } while one is asked.
const asking = ref(null);
const question = () => (asking.value ? chatQuestion(asking.value.action, asking.value.chat, titleOf(asking.value.chat)) : null);
function confirmAsked() {
  command(QUESTION_COMMANDS[asking.value.action], { chatId: asking.value.chat.id });
  asking.value = null;
}

function openMenu(event, items) {
  menu.value = { open: true, target: [event.clientX, event.clientY], items };
}

function chatMenu(event, chat, place) {
  openMenu(event, chatMenuItems({
    chat,
    place,
    sections: props.sections,
    me: props.me,
    manages: props.manages,
    command,
    startRename,
    askDelete: () => { asking.value = { action: "remove", chat }; },
    askLeave: () => { asking.value = { action: "leave", chat }; },
    askArchive: () => { asking.value = { action: "archive", chat }; }
  }));
}

function sectionMenu(event, section, index) {
  openMenu(event, sectionMenuItems({ section, index, count: props.sections.length, command, startRename: startSectionRename }));
}

// Inline rename of chats and sections: Enter commits, Escape cancels.
const renamingChatId = ref("");
const renamingSectionId = ref("");
const renameValue = ref("");

async function selectInput() {
  await nextTick();
  const input = document.querySelector(".mb-inline-name input");
  input?.focus();
  input?.select();
}

function startRename(chat) {
  renamingChatId.value = chat.id;
  renameValue.value = chat.title || "";
  selectInput();
}

function startSectionRename(section) {
  renamingSectionId.value = section.id;
  renameValue.value = section.name;
  selectInput();
}

watch(() => props.editingSectionId, (id) => {
  const section = props.sections.find((entry) => entry.id === id);
  if (section) startSectionRename(section);
});

function commitRename() {
  const name = renameValue.value.trim();
  if (renamingChatId.value) command("renameChat", { chatId: renamingChatId.value, title: name || null });
  if (renamingSectionId.value && name) command("renameSection", { sectionId: renamingSectionId.value, name });
  cancelRename();
}

function cancelRename() {
  renamingChatId.value = "";
  renamingSectionId.value = "";
}

function onRenameKeydown(event) {
  if (event.key === "Enter") {
    event.preventDefault();
    commitRename();
  } else if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    cancelRename();
  }
}

const { draggingChatId, dropGroupKey, tileOrder, tiles, pinnedRooms, startRowDrag, startTileDrag, overTile, dropTiles, overGroup, dropOnGroup, endDrag } =
  useChatDrag({ model: () => props.model, command, titleOf });

// Someone else typing in a chat, as its row says it (useChatTyping.js): "Ana is typing", or "".
const typingOf = (chat) => (chat ? typingLine(typingNames(chat, props.me)) : "");

function previewText(chat) {
  const draft = chat.id !== props.currentChatId ? String(props.drafts[chat.id] || "").trim() : "";
  return draft ? { draft: true, text: draft } : { draft: false, text: previewLine(chat, props.me) };
}

// What a row is called to a screen reader: its name, and Private for a private room.
const rowLabel = (chat) => (chat.kind === "private" && !isDirect(chat) && !chat.directPerson ? `${titleOf(chat)}, private` : titleOf(chat));
// What a row says on hover and to a screen reader as its description: its full name, then what it waits for, its
// draft or its latest message.
function rowTip(chat) {
  if (!chat) return "";
  const waiting = waitingTaskOf(chat);
  const { draft, text } = previewText(chat);
  const line = typingOf(chat) ? `${typingOf(chat)}…` : waiting ? `Waiting for you: ${waiting}` : draft ? `Draft: ${text}` : text;
  return line ? `${titleOf(chat)}\n${line}` : titleOf(chat);
}
const hasDraft = (chat) => Boolean(chat) && previewText(chat).draft;
// What a room's or a pinned chat's row shows (MercbotChatRow): its name and kind, where it stands (open, switching to,
// dragged, a hint), its marks (draft, typing, waiting, mentioned, unread), its face's mood and its rename field.
const chatRow = (chat) => ({
  label: rowLabel(chat),
  name: titleOf(chat),
  tip: rowTip(chat),
  kindIcon: kindIcon(chat),
  kindLabel: kindLabel(chat),
  selected: chat.id === props.currentChatId,
  switching: chat.id === props.switchHighlightId,
  dragging: chat.id === draggingChatId.value,
  hint: props.hints[chat.id],
  draft: hasDraft(chat),
  typing: typingOf(chat),
  waiting: waitingTaskOf(chat),
  mentioned: chat.mentioned,
  unread: chat.unread,
  chat,
  me: props.me,
  mood: moodOf(chat),
  renaming: renamingChatId.value === chat.id,
  renameValue: renamingChatId.value === chat.id ? renameValue.value : ""
});
const entryName = (entry) => (entry.entry === "bot" ? entry.bot.name : entry.person.name);
// A person's or bot's description: as its chat's row says it, then a bot's template and its line.
const entryTip = (entry) => [entry.chat ? rowTip(entry.chat) : entryName(entry), entry.templateLine].filter(Boolean).join("\n");
const entryMood = (entry) => (entry.chat ? moodOf(entry.chat) : hoveredChatId.value === entry.id ? "hover" : "idle");

// A person's or a bot's row with a direct chat already has its menu: Pin, Mark as read or unread, Copy chat ID, Leave.
function entryMenu(event, entry) {
  if (entry.chat) chatMenu(event, entry.chat, "direct");
}

// Apps, folded, keeps the apps that need the person (news in their chat) or are open, as Rooms, People and Bots keep
// theirs, and its title counts the rest, the home's other apps under "N more" too.
const appsShown = computed(() => (props.folded.apps ? props.apps.filter((app) => app.unread || app.selected) : props.apps));
const appsHidden = computed(() => (props.folded.apps ? props.apps.length - appsShown.value.length + props.moreApps : 0));
// People shows while the home has someone else, or while a copy's + lets the person invite someone: once the home's
// people and bots have answered (model.members), since until then a home with one person can't be told from one with more.
const membersReady = computed(() => props.model.members !== "loading" && props.model.members !== "failed");
const peopleShown = computed(() => membersReady.value && (props.model.people.count > 0 || props.peopleActions.length > 0));
const SECTIONS = computed(() => [
  { key: "people", title: "People", section: props.model.people, shown: peopleShown.value },
  { key: "bots", title: "Bots", section: props.model.bots, shown: true }
]);
</script>

<template>
  <div class="mb-list">
    <!-- The person's pinned chats with people and bots (D-135, D-189, D-207): at the top of the list, each a row like any
         other, with its pin mark, dragged to reorder them. Pinned rooms are in Rooms. -->
    <section
      v-if="tiles.length"
      class="mb-pinned"
      :class="{ 'mb-drop-zone': tileOrder }"
      aria-label="Pinned chats"
      @dragover.prevent
      @drop.prevent="dropTiles"
    >
      <ul class="mb-rows">
        <li v-for="chat in tiles" :key="chat.id">
          <MercbotChatRow
            v-bind="chatRow(chat)"
            pinned
            :draggable="renamingChatId === chat.id ? 'false' : 'true'"
            rename-placeholder="Its members' names"
            @update:rename-value="renameValue = $event"
            @rename-keydown="onRenameKeydown"
            @rename-commit="commitRename"
            @click="emit('select', chat.id)"
            @contextmenu.prevent="chatMenu($event, chat, 'tile')"
            @mouseenter="hoveredChatId = chat.id"
            @mouseleave="hoveredChatId = ''"
            @dragstart="startTileDrag($event, chat)"
            @dragenter.prevent="overTile(chat)"
            @dragend="endDrag"
          />
        </li>
      </ul>
    </section>

    <!-- Rooms: the person's own by section, then the public ones they aren't in, faded. -->
    <section class="mb-section" aria-label="Rooms">
      <div class="mb-section__head">
        <button type="button" class="mb-section__title" :aria-expanded="!folded.rooms" @click="command('foldSection', { section: 'rooms' })">
          <span class="mb-section__label">Rooms</span>
          <span v-if="folded.rooms && model.rooms.hiddenCount" class="mb-header__count">{{ model.rooms.hiddenCount }}</span>
        </button>
        <MercbotIconButton icon="$add" label="New room" tone="bare" size="small" density="comfortable" :icon-size="18" @click="emit('new-room')" />
      </div>

      <!-- The home's everyone chat, pinned for everyone in it (D-135): always the first row, with a pin mark, a pinned
           chat's menu (no Pin, no Move to) and no drag. Then the rooms the person pinned (D-207), in their own order
           whatever comes in, dragged to reorder them. A list named Pinned rooms. -->
      <ul
        v-if="model.rooms.everyone.length || pinnedRooms.length"
        class="mb-rows mb-rows--pinned"
        aria-label="Pinned rooms"
        :class="{ 'mb-drop-zone': tileOrder }"
        @dragover.prevent
        @drop.prevent="dropTiles"
      >
        <li v-for="chat in [...model.rooms.everyone, ...pinnedRooms]" :key="chat.id" :class="{ 'mb-pinned-room': !chat.everyone }">
          <MercbotChatRow
            v-bind="chatRow(chat)"
            pinned
            :draggable="chat.everyone || renamingChatId === chat.id ? 'false' : 'true'"
            :rename-placeholder="chat.everyone ? undefined : 'Its members\' names'"
            @update:rename-value="renameValue = $event"
            @rename-keydown="onRenameKeydown"
            @rename-commit="commitRename"
            @click="emit('select', chat.id)"
            @contextmenu.prevent="chatMenu($event, chat, 'tile')"
            @mouseenter="hoveredChatId = chat.id"
            @mouseleave="hoveredChatId = ''"
            @dragstart="startTileDrag($event, chat)"
            @dragenter.prevent="overTile(chat)"
            @dragend="endDrag"
          />
        </li>
      </ul>

      <div
        v-for="(group, groupIndex) in model.groups"
        :key="group.key"
        class="mb-group"
        :class="{ 'mb-drop-zone': dropGroupKey === group.key }"
        @dragover.prevent="overGroup(group)"
        @drop.prevent="dropOnGroup(group)"
      >
        <div v-if="group.kind === 'section'" class="mb-header-wrap">
          <v-text-field
            v-if="renamingSectionId === group.section.id"
            v-model="renameValue"
            class="mb-inline-name mb-inline-name--header"
            aria-label="Section name"
            @keydown="onRenameKeydown"
            @blur="commitRename"
            variant="outlined" density="compact" hide-details
          />
          <button
            v-else
            type="button"
            class="mb-header mb-header--toggle"
            :aria-expanded="!group.section.collapsed"
            @click="command('toggleSection', { section: group.section })"
            @contextmenu.prevent="sectionMenu($event, group.section, groupIndex)"
          >
            <span class="mb-header__label">{{ group.section.name }}</span>
            <span v-if="group.section.collapsed" class="mb-header__count">{{ group.chats.length }}</span>
            <v-icon class="mb-header__chevron" :icon="group.section.collapsed ? '$chevronRight' : '$expand'" size="14" />
          </button>
        </div>
        <div v-else-if="group.kind === 'unassigned'" class="mb-header-wrap">
          <span class="mb-header"><span class="mb-header__label">Unassigned</span></span>
        </div>

        <template v-if="!group.section?.collapsed">
          <p v-if="group.kind === 'section' && !group.chats.length" class="mb-empty-hint">Nothing filed yet: drop a room in</p>
          <!-- Rows slide when they reorder (mb-reorder-move), and come and go at once: a room someone leaves isn't drawn
               beside its faded row for the frames a leave would take. -->
          <TransitionGroup tag="ul" name="mb-reorder" class="mb-rows" :css="false">
            <li v-for="chat in group.chats" :key="chat.id">
              <MercbotChatRow
                v-bind="chatRow(chat)"
                draggable="true"
                rename-placeholder="Its members' names"
                @update:rename-value="renameValue = $event"
                @rename-keydown="onRenameKeydown"
                @rename-commit="commitRename"
                @click="emit('select', chat.id)"
                @contextmenu.prevent="chatMenu($event, chat, 'row')"
                @mouseenter="hoveredChatId = chat.id"
                @mouseleave="hoveredChatId = ''"
                @dragstart="startRowDrag($event, chat)"
                @dragend="endDrag"
              />
            </li>
          </TransitionGroup>
        </template>
      </div>

      <ul v-if="model.rooms.faded.length || model.rooms.fadedMore || (model.rooms.fadedCount > 3 && !folded.rooms)" class="mb-rows">
        <li v-if="model.rooms.fadedMore">
          <button type="button" class="mb-more" :aria-expanded="false" @click="command('toggleMore', { section: 'rooms' })">
            {{ model.rooms.fadedMore }} more public {{ model.rooms.fadedMore === 1 ? "room" : "rooms" }}
          </button>
        </li>
        <li v-for="chat in model.rooms.faded" :key="chat.id">
          <MercbotChatRow
            :label="rowLabel(chat)"
            :name="titleOf(chat)"
            :tip="`${rowTip(chat)}\nYou're not in it yet: opening it joins you.`"
            :kind-icon="kindIcon(chat)"
            :kind-label="kindLabel(chat)"
            :selected="chat.id === currentChatId"
            :switching="chat.id === switchHighlightId"
            :hint="hints[chat.id]"
            faded
            :chat="chat"
            :me="me"
            still
            @click="emit('select', chat.id)"
          />
        </li>
        <li v-if="model.rooms.fadedCount > 3 && !model.rooms.fadedMore && !folded.rooms">
          <button type="button" class="mb-more" :aria-expanded="true" @click="command('toggleMore', { section: 'rooms' })">Show fewer</button>
        </li>
      </ul>
      <button v-if="model.rooms.empty" type="button" class="mb-foot" @click="emit('new-room')">+ New room</button>
    </section>

    <!-- The home's apps, for everyone in it (D-35, 2026-12-07): its pinned apps, then its other live apps and the apps whose
         bot the person talks to (D-147): each opens the app, its chat too when that has news or put it here. Pressed, its
         page starts loading before the click (usePinnedApps' press). -->
    <section v-if="apps.length || appsProblem || canGetApps" class="mb-section" aria-label="Apps" data-tour="apps">
      <div class="mb-section__head">
        <button type="button" class="mb-section__title" :aria-expanded="!folded.apps" @click="command('foldSection', { section: 'apps' })">
          <span class="mb-section__label">Apps</span>
          <span v-if="appsHidden" class="mb-header__count">{{ appsHidden }}</span>
        </button>
        <!-- More apps come from BotApp Center's Get BotApps (D-202), for those who may install them. -->
        <MercbotIconButton v-if="canGetApps" icon="$add" label="Get BotApps" tone="bare" size="small" density="comfortable" :icon-size="18" data-testid="get-apps" @click="emit('get-apps')" />
      </div>
      <v-alert v-if="appsProblem && !folded.apps" type="error" variant="tonal" density="compact" class="mb-apps-problem" data-testid="sidebar-apps-problem">
        {{ appsProblem }}
        <template #append><v-btn variant="text" size="small" @click="emit('retry-apps')">Try again</v-btn></template>
      </v-alert>
      <!-- A home with no apps yet says so under its +, rather than showing a bare heading. -->
      <p v-if="!apps.length && !moreApps && !appsProblem && !folded.apps" class="mb-empty-hint">No apps yet</p>
      <ul v-if="appsShown.length || (moreApps && !folded.apps)" class="mb-rows">
        <li v-for="app in appsShown" :key="app.id" v-memo="[app]">
          <MercbotSidebarRow
            :label="app.name"
            :data-tour="`app-${app.slug}`"
            :name="app.name"
            :unread="app.unread"
            :selected="app.selected"
            @pointerdown="emit('press-app', app, $event)"
            @pointercancel="emit('let-go-app', app)"
            @click="emit('open-app', app)"
          >
            <AppTile :icon="app.icon" :color="app.color" :picture="app.picture" :size="24" />
          </MercbotSidebarRow>
        </li>
        <!-- The home's other apps, in BotApp Center. -->
        <li v-if="moreApps && !folded.apps">
          <button type="button" class="mb-more" data-testid="more-apps" :aria-label="`${moreApps} more apps, in BotApp Center`" @click="emit('more-apps')">{{ moreApps }} more</button>
        </li>
      </ul>
    </section>

    <!-- People and Bots: each one's direct chat, made when first opened. -->
    <template v-for="part in SECTIONS" :key="part.key">
      <section v-if="part.shown" class="mb-section" :aria-label="part.title">
        <div class="mb-section__head">
          <button type="button" class="mb-section__title" :aria-expanded="!folded[part.key]" @click="command('foldSection', { section: part.key })">
            <span class="mb-section__label">{{ part.title }}</span>
            <span v-if="folded[part.key] && part.section.hiddenCount" class="mb-header__count">{{ part.section.hiddenCount }}</span>
          </button>
          <template v-if="part.key === 'people'">
            <component :is="action.component" v-for="(action, at) in peopleActions" :key="at" :home-name="homeName" />
          </template>
          <MercbotIconButton v-else icon="$add" label="Add bots" tone="bare" size="small" density="comfortable" :icon-size="18" @click="emit('add-bots')" />
        </div>
        <!-- Until the home's people and bots answer, Bots holds rows in their shape; a read that failed says so here,
             with Try again, rather than looking like a home with no bots. -->
        <ul v-if="part.key === 'bots' && model.members === 'loading'" class="mb-rows" aria-busy="true" aria-label="Loading bots">
          <li v-for="index in 2" :key="index"><v-skeleton-loader type="list-item-avatar" class="mb-row-skeleton" /></li>
        </ul>
        <v-alert v-else-if="part.key === 'bots' && model.members === 'failed'" type="error" variant="tonal" density="compact" class="mb-members-failed">
          Your home's people and bots didn't load.
          <template #append>
            <v-btn variant="text" size="small" @click="command('loadTeam')">Try again</v-btn>
          </template>
        </v-alert>
        <!-- People shown with nobody in it yet (a copy's + lets the person invite someone) says so, not a bare heading. -->
        <p v-else-if="part.key === 'people' && !part.section.count && !folded.people" class="mb-empty-hint">Nobody else here yet</p>
        <ul v-else class="mb-rows">
          <li v-for="entry in [...part.section.shown, ...(part.section.moreOpen ? part.section.more : [])]" :key="entry.id">
            <MercbotChatRow
              :label="entryName(entry)"
              :name="entryName(entry)"
              :detail="entry.templateName"
              :tip="entryTip(entry)"
              :selected="Boolean(entry.chat) && entry.chat.id === currentChatId"
              :switching="entry.id === switchHighlightId"
              :hint="hints[entry.id]"
              :draft="hasDraft(entry.chat)"
              :typing="typingOf(entry.chat)"
              :waiting="entry.chat ? waitingTaskOf(entry.chat) : ''"
              :mentioned="entry.mentioned"
              :unread="entry.unread"
              :bot="entry.entry === 'bot' ? entry.bot : null"
              :person="entry.entry === 'bot' ? '' : entry.person.name"
              :mood="entry.entry === 'bot' ? entryMood(entry) : 'idle'"
              @click="emit('select', entry.id)"
              @contextmenu.prevent="entryMenu($event, entry)"
              @mouseenter="hoveredChatId = entry.id"
              @mouseleave="hoveredChatId = ''"
            />
          </li>
          <li v-if="part.section.more.length">
            <button type="button" class="mb-more" :aria-expanded="part.section.moreOpen" @click="command('toggleMore', { section: part.key })">
              {{ part.section.moreOpen ? "Show fewer" : `${part.section.more.length} more` }}
            </button>
          </li>
        </ul>
        <button v-if="part.key === 'bots' && membersReady && !part.section.count" type="button" class="mb-foot" @click="emit('add-bots')">+ Add bots</button>

        <!-- Bots that have left: each opens its card, where whoever may resumes it. -->
        <template v-if="part.key === 'bots' && part.section.archived.length && !folded.bots">
          <button type="button" class="mb-more" :aria-expanded="part.section.archivedOpen" @click="command('toggleMore', { section: 'archivedBots' })">
            Archived bots<span v-if="!part.section.archivedOpen" class="mb-header__count"> {{ part.section.archived.length }}</span>
          </button>
          <ul v-if="part.section.archivedOpen" class="mb-rows" aria-label="Archived bots">
            <li v-for="bot in part.section.archived" :key="bot.id">
              <MercbotChatRow
                :label="`${bot.name}, archived`"
                :name="bot.name"
                :tip="`${bot.name}\n${leftLine(bot)}`"
                faded
                :bot="bot"
                still
                @click="emit('open-member', `bot:${bot.id}`)"
              />
            </li>
          </ul>
        </template>
      </section>
    </template>

    <section v-if="model.hidden.length" class="mb-group">
      <div class="mb-header-wrap">
        <button type="button" class="mb-header mb-header--toggle" :aria-expanded="hiddenExpanded" @click="command('toggleHidden')">
          <span class="mb-header__label">Hidden chats</span>
          <span v-if="!hiddenExpanded" class="mb-header__count">{{ model.hidden.length }}</span>
          <v-icon class="mb-header__chevron" :icon="hiddenExpanded ? '$expand' : '$chevronRight'" size="14" />
        </button>
      </div>
      <ul v-if="hiddenExpanded" class="mb-rows">
        <li v-for="chat in model.hidden" :key="chat.id">
          <MercbotChatRow
            :label="rowLabel(chat)"
            :name="titleOf(chat)"
            :tip="rowTip(chat)"
            :selected="chat.id === currentChatId"
            :switching="chat.id === switchHighlightId"
            :hint="hints[chat.id]"
            :mentioned="chat.mentioned"
            :unread="chat.unread"
            :chat="chat"
            :me="me"
            :renaming="renamingChatId === chat.id"
            :rename-value="renamingChatId === chat.id ? renameValue : ''"
            @update:rename-value="renameValue = $event"
            @rename-keydown="onRenameKeydown"
            @rename-commit="commitRename"
            @click="emit('select', chat.id)"
            @contextmenu.prevent="chatMenu($event, chat, 'hidden')"
          />
        </li>
      </ul>
    </section>

    <!-- Archived chats: read-only for everyone in them, collapsed until opened, last in the list. -->
    <section v-if="model.archivedCount || model.archived.length" class="mb-group" aria-label="Archived chats">
      <div class="mb-header-wrap">
        <button type="button" class="mb-header mb-header--toggle" :aria-expanded="archivedExpanded" @click="command('toggleArchived')">
          <span class="mb-header__label">Archived chats</span>
          <span v-if="!archivedExpanded" class="mb-header__count">{{ model.archivedCount }}</span>
          <v-icon class="mb-header__chevron" :icon="archivedExpanded ? '$expand' : '$chevronRight'" size="14" />
        </button>
      </div>
      <ul v-if="archivedExpanded" class="mb-rows">
        <li v-for="chat in model.archived" :key="chat.id">
          <MercbotChatRow
            :label="`${titleOf(chat)}, archived`"
            :name="titleOf(chat)"
            :tip="`${titleOf(chat)}\nArchived · read-only`"
            :selected="chat.id === currentChatId"
            :switching="chat.id === switchHighlightId"
            :hint="hints[chat.id]"
            faded
            :chat="chat"
            :me="me"
            still
            @click="emit('select', chat.id)"
            @contextmenu.prevent="chatMenu($event, chat, 'archived')"
          />
        </li>
        <li v-if="model.archivedMore">
          <button type="button" class="mb-more" @click="command('moreArchived')">{{ Math.max(model.archivedCount - model.archived.length, 1) }} more</button>
        </li>
      </ul>
    </section>

    <MercbotContextMenu v-model="menu.open" :target="menu.target" :items="menu.items" />
    <MercbotConfirmDialog
      :model-value="Boolean(asking)"
      :title="question()?.title || ''"
      :text="question()?.text || ''"
      :confirm-label="question()?.confirmLabel"
      :danger="Boolean(question()?.danger)"
      @update:model-value="!$event && (asking = null)"
      @confirm="confirmAsked"
    />
  </div>
</template>

<style scoped src="./MercbotChatList.css"></style>
<style>
/* The picture under the pointer while a chat's row is dragged (useChatDrag.js makes it on the page, outside this list,
   so it isn't scoped): a sidebar row's look, a 24px initial and the name, floating as a popover does (docs/ui-style.md
   sections 3 to 5), drawn off the screen, where the browser takes its picture. */
.mb-drag-ghost {
  position: fixed;
  top: -1000px;
  left: 0;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 240px;
  height: 32px;
  padding: 0 12px 0 4px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 8px;
  background: rgb(var(--v-theme-surface));
  box-shadow: var(--mb-shadow-popover);
  color: rgb(var(--v-theme-on-surface));
  font-size: 13px;
  line-height: 18px;
}

.mb-drag-ghost span {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: rgb(var(--v-theme-surface-container-highest));
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 11px;
  font-weight: 600;
}

.mb-drag-ghost b {
  overflow: hidden;
  font-weight: 400;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
