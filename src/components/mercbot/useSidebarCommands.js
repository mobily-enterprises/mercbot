import { botsApi } from "./botsApi.js";
import { chatsApi } from "./chatsApi.js";
import { shellPreferences } from "./shellPreferences.js";

/**
 * The shell's commands, from the sidebar's menus and sections, a member's card and Chat details. Each one changes the server,
 * then the local state from its answer. `store` holds the chats (useChatMessages), `team` the home's members (useTeam);
 * `editingSectionId` is the section being renamed. `dropChat` takes a chat off the list (and opens another if it was
 * open), `open` holds the account menu's dialogs, `copy` copies text to the clipboard and `reportFailure` explains a
 * command that failed: the server's own words where it refused (who may, D-112). `homeName` names the home, for the
 * everyone chat's refusals. `homeSlug` names it for the sidebar's folded sections, saved per device and home; `more`
 * holds each section's "N more" opened, for this visit. `archived` reads the person's archived chats as they're shown
 * (useArchivedChats).
 * @param {object} options
 * @param {import("vue").Ref<Array<import("../../types.js").ChatSection>>} options.sections The sidebar's sections.
 */
export function useSidebarCommands({
  sections, editingSectionId, store, team, dropChat, open, copy, reportFailure, homeName, homeSlug, more, archived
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

  // The everyone chat has everyone in the home (O9): no one leaves it, or is taken out of it, but by leaving the home.
  const EVERYONE_REFUSED = {
    leaveChat: () => `Everyone in ${homeName()} is in this chat. You leave it only by leaving the home.`,
    removePerson: () => `Everyone in ${homeName()} is in this chat, so no one can be taken out of it.`
  };
  // A refusal the server words (who may, a chat archived meanwhile, a direct chat taking no one else) is said as is.
  const said = (name, error) => {
    if (error?.code === "bots_chat_everyone") return (EVERYONE_REFUSED[name] || EVERYONE_REFUSED.removePerson)();
    return [403, 404, 409].includes(error?.status) && error.message;
  };

  const COMMANDS = {
    pin: ({ chatId }) => place(chatId, { pinned: true }),
    unpin: ({ chatId }) => place(chatId, { pinned: false }),
    markUnread: ({ chatId }) => place(chatId, { unread: true }),
    markRead: ({ chatId }) => place(chatId, { unread: false }),
    hide: ({ chatId }) => place(chatId, { hidden: true }),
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
    removePerson: ({ chatId, userId }) => chatsApi.removePerson(chatId, userId).then((result) => changed(result, chatId)),
    addBot: ({ chatId, botId }) => chatsApi.addBot(chatId, botId).then(updated),
    removeBot: ({ chatId, botId }) => chatsApi.removeBot(chatId, botId).then(updated),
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
    // A deleted section's chats go back to the list's main part, as the server puts them.
    deleteSection: ({ sectionId }) => chatsApi.removeSection(sectionId).then((result) => {
      takeSections(result);
      for (const chat of store.chatsNow().filter((entry) => entry.sectionId === sectionId)) store.updateChat({ id: chat.id, sectionId: null });
    }),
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
    // Settings, at a section when one is named (a bot card's link to the home's common knowledge), else General.
    openSettings: ({ section, bot } = {}) => open.settings(section || "general", { bot }),
    openUsage: () => open.settings("usage")
  };

  async function runCommand({ name, args }) {
    try {
      await COMMANDS[name](args);
    } catch (error) {
      reportFailure(said(name, error) || "That didn't work. Try again.", error);
    }
  }

  return { runCommand };
}
