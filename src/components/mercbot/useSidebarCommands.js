import { botsApi } from "./botsApi.js";
import { chatsApi } from "./chatsApi.js";
import { shellPreferences } from "./shellPreferences.js";
import { saidByServer } from "./accountApi.js";

/**
 * The shell's commands, from the sidebar's menus and sections, a member's card and Chat details. Each one changes the server,
 * then the local state from its answer. `store` holds the chats (useChatMessages), `team` the home's members (useTeam);
 * `editingSectionId` is the section being renamed. `dropChat` takes a chat off the list (and opens another if it was
 * open), `open` holds the account menu's dialogs, `copy` copies text to the clipboard and `reportFailure` explains a
 * command that failed: the server's own words where it refused (who may, D-112). `homeSlug` names it for the sidebar's folded sections, saved per device and home; `more`
 * holds each section's "N more" opened, for this visit. `archived` reads the person's archived chats as they're shown
 * (useArchivedChats). What can be put back is done at once and said with Undo (`notify(message, action)`, the shell's
 * snackbar): a chat hidden from the sidebar, a person or a bot taken out of a room, a section deleted.
 * @param {object} options
 * @param {import("vue").Ref<Array<import("../../types.js").ChatSection>>} options.sections The sidebar's sections.
 */
export function useSidebarCommands({
  sections, editingSectionId, store, team, dropChat, open, copy, reportFailure, homeSlug, more, archived, notify
}) {
  /** A chat change the server answers with the chat: its new fields go into the list. */
  const updated = ({ chat }) => store.updateChat(chat);
  const place = (chatId, changes) => chatsApi.changePlace(chatId, changes).then(updated);
  // A section or pin command answers only what it changed (the sections, the pins, a chat it moved), never a page of the
  // list, so the chats the list has (hidden ones, those past its first page) stay as they are.
  const takeSections = (result) => {
    sections.value = result.sections;
  };
  /** The person's pins in their new order (`pins`, their ids), on the chats the list has. */
  const takePins = ({ pins }) => {
    pins.forEach((id, pinPosition) => {
      if (store.knowsChat(id)) store.updateChat({ id, pinPosition, pinned: true });
    });
  };
  /** A chat change the server answers with the chat, or with it gone for this person. */
  const changed = (result, chatId) => {
    if (result?.chat) store.updateChat(result.chat);
    else dropChat(chatId);
  };

  // A refusal the server words (who may, a chat archived meanwhile, a direct chat taking no one else, the everyone chat,
  // which no one leaves, is taken out of, archives or deletes, O9; a bad name, a limit) is said as the server words it.
  const said = (error) => (error?.status < 500 ? saidByServer(error, "") : "");
  /** Said in the snackbar with Undo, which runs `undo`; an Undo refused says why, as a command does. */
  const withUndo = (message, undo) => notify(message, {
    label: "Undo",
    handler: async () => {
      try {
        await undo();
      } catch (error) {
        reportFailure(said(error) || "That didn't work. Try again.", error);
      }
    }
  });
  const titleOf = (chatId) => store.chatOf(chatId)?.title || "";
  const nameIn = (chatId, list, key, id) => store.chatOf(chatId)?.[list]?.find((member) => String(member[key]) === String(id))?.name || "";
  /** A person or bot taken out of a room: said by name with Undo, which brings them back in; one who left isn't. */
  const takenOut = (chatId, name, result, undo) => {
    if (!result?.chat) return;
    const room = titleOf(chatId);
    withUndo(`Took ${name || "them"} out${room ? ` of ${room}` : ""}.`, undo);
  };
  /** A deleted section made again from what it was: its name, its place among the others, folded or not, its chats. */
  async function restoreSection({ name, collapsed, index, chatIds }) {
    const known = new Set(sections.value.map((section) => section.id));
    takeSections(await chatsApi.createSection(name));
    const made = sections.value.find((section) => !known.has(section.id));
    if (!made) return;
    if (collapsed) {
      const { section } = await chatsApi.updateSection(made.id, { collapsed: true });
      sections.value = sections.value.map((entry) => (entry.id === section.id ? section : entry));
    }
    for (let at = sections.value.length - 1; at > index; at -= 1) takeSections(await chatsApi.moveSection(made.id, "up"));
    for (const chatId of chatIds) await place(chatId, { sectionId: made.id });
  }

  const COMMANDS = {
    pin: ({ chatId }) => place(chatId, { pinned: true }),
    unpin: ({ chatId }) => place(chatId, { pinned: false }),
    markUnread: ({ chatId }) => place(chatId, { unread: true }),
    markRead: ({ chatId }) => place(chatId, { unread: false }),
    hide: async ({ chatId }) => {
      await place(chatId, { hidden: true });
      const title = titleOf(chatId);
      // Amazing mode has no sidebar: there it's under Put away, in Go to a room (MercbotRoomPicker.vue).
      const where = shellPreferences.mode === "amazing"
        ? `${title ? `${title} is put away` : "Put away"}: it's under Put away in Go to a room.`
        : `${title ? `${title} is hidden` : "Hidden"} from the sidebar: it's under Hidden chats.`;
      withUndo(where, () => place(chatId, { hidden: false }));
    },
    show: ({ chatId }) => place(chatId, { hidden: false }),
    mute: ({ chatId }) => place(chatId, { muted: true }),
    unmute: ({ chatId }) => place(chatId, { muted: false }),
    moveChat: ({ chatId, sectionId }) => place(chatId, { sectionId }),
    copyId: ({ chatId }) => copy(`mbc-${chatId}`, "Chat ID copied"),
    renameChat: ({ chatId, title }) => chatsApi.rename(chatId, title).then(updated),
    setJoinIn: ({ chatId, on }) => chatsApi.setJoinIn(chatId, on).then(updated),
    archiveChat: ({ chatId }) => chatsApi.archive(chatId).then(updated),
    unarchiveChat: ({ chatId }) => chatsApi.unarchive(chatId).then(updated),
    // Leaving a private chat, or the last person leaving it (which deletes it), takes it off the list.
    leaveChat: ({ chatId }) => chatsApi.leave(chatId).then((result) => changed(result, chatId)),
    deleteChat: ({ chatId }) => chatsApi.remove(chatId).then(() => dropChat(chatId)),
    addPerson: ({ chatId, userId }) => chatsApi.addPerson(chatId, userId).then(updated),
    // Invite's picks, people and bots, into a room in one request.
    invite: ({ chatId, picks }) => chatsApi.addMembers(chatId, {
      people: picks.filter((pick) => pick.kind === "person").map((pick) => pick.id),
      bots: picks.filter((pick) => pick.kind !== "person").map((pick) => pick.id)
    }).then(updated),
    removePerson: async ({ chatId, userId }) => {
      const name = nameIn(chatId, "people", "userId", userId);
      const result = await chatsApi.removePerson(chatId, userId);
      changed(result, chatId);
      takenOut(chatId, name, result, () => chatsApi.addPerson(chatId, userId).then(updated));
    },
    addBot: ({ chatId, botId }) => chatsApi.addBot(chatId, botId).then(updated),
    removeBot: async ({ chatId, botId }) => {
      const name = nameIn(chatId, "bots", "botId", botId);
      const result = await chatsApi.removeBot(chatId, botId);
      updated(result);
      takenOut(chatId, name, result, () => chatsApi.addBot(chatId, botId).then(updated));
    },
    makeLeader: ({ chatId, botId }) => chatsApi.chooseLeader(chatId, botId).then(updated),
    reorderPins: ({ chatIds }) => chatsApi.reorderPins(chatIds).then(takePins),
    // Made from a chat, the section holds it: the server answers that chat too.
    createSection: async ({ chatId }) => {
      const result = await chatsApi.createSection("New section", chatId);
      const known = new Set(sections.value.map((section) => section.id));
      takeSections(result);
      if (result.chat) store.updateChat(result.chat);
      editingSectionId.value = result.sections.find((section) => !known.has(section.id))?.id || "";
    },
    renameSection: ({ sectionId, name }) =>
      chatsApi.updateSection(sectionId, { name }).then(({ section }) => {
        editingSectionId.value = "";
        sections.value = sections.value.map((entry) => (entry.id === section.id ? section : entry));
      }),
    // Folded at once; a fold the server refuses goes back as it was.
    toggleSection: async ({ section }) => {
      const fold = (collapsed) => {
        sections.value = sections.value.map((entry) => (entry.id === section.id ? { ...entry, collapsed } : entry));
      };
      fold(!section.collapsed);
      try {
        await chatsApi.updateSection(section.id, { collapsed: !section.collapsed });
      } catch (error) {
        fold(Boolean(section.collapsed));
        throw error;
      }
    },
    moveSection: ({ sectionId, direction }) => chatsApi.moveSection(sectionId, direction).then(takeSections),
    // A deleted section's chats go back to the list's main part, as the server puts them; Undo makes it again with
    // every chat the server says it held, archived ones the page hasn't read too.
    deleteSection: async ({ sectionId }) => {
      const index = sections.value.findIndex((section) => section.id === sectionId);
      const { name = "", collapsed = false } = sections.value[index] || {};
      const result = await chatsApi.removeSection(sectionId);
      takeSections(result);
      const chatIds = result.chatIds || [];
      for (const chatId of chatIds) if (store.knowsChat(chatId)) store.updateChat({ id: chatId, sectionId: null });
      withUndo(`Deleted the section “${name}”. Its chats stay in your list.`, () => restoreSection({ name, collapsed, index, chatIds }));
    },
    toggleHidden: () => {
      shellPreferences.hiddenExpanded = !shellPreferences.hiddenExpanded;
    },
    // Archived chats opened: their first page read, once (useArchivedChats); Show more reads the next.
    toggleArchived: () => {
      shellPreferences.archivedExpanded = !shellPreferences.archivedExpanded;
      if (shellPreferences.archivedExpanded) return archived.load();
    },
    moreArchived: () => archived.load({ more: true }),
    // Rooms, People or Bots folded or unfolded by its title, kept on this device for this home.
    foldSection: ({ section }) => {
      const folded = shellPreferences.folded[homeSlug()] || {};
      shellPreferences.folded = { ...shellPreferences.folded, [homeSlug()]: { ...folded, [section]: !folded[section] } };
    },
    // A section's "N more" (or "Archived bots") opened or closed, for this visit.
    toggleMore: ({ section }) => {
      more.value = { ...more.value, [section]: !more.value[section] };
    },
    // The home's bots (a bot's card): a bot renamed, archived or unarchived for everyone (D-108). Archiving replaced
    // deleting (D11). The main bot is chosen in Settings (D-119).
    renameBot: ({ botId, name }) => botsApi.update(botId, { name }).then(({ bot }) => team.updateBot(bot)),
    archiveBot: ({ botId }) => botsApi.archiveBot(botId).then(({ bot }) => team.updateBot(bot)),
    unarchiveBot: ({ botId }) => botsApi.unarchiveBot(botId).then(({ bot }) => team.updateBot(bot)),
    // The account menu's support items.
    openShortcuts: () => {
      open.shortcuts.value = true;
    },
    openAbout: () => {
      open.about.value = true;
    },
    // Settings, at a section when one is named (a bot card's link to the home's common knowledge), else All settings;
    // Recurring tasks filtered to the bot or chat named (a bot's card's link, a chat's details').
    openSettings: ({ section, bot, chat } = {}) => open.settings(section || "", { bot, chat }),
    openUsage: () => open.settings("usage")
  };

  async function runCommand({ name, args }) {
    try {
      await COMMANDS[name](args);
    } catch (error) {
      reportFailure(said(error) || "That didn't work. Try again.", error);
    }
  }

  return { runCommand };
}
