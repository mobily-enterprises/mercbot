import { shallowRef } from "vue";

// A bot's card and a person's card as cards (amazing mode, D-322; plan item 35): the member card Classic shows in its
// Details (MercbotMemberCard.vue), on the shared dialog frame, so in amazing mode it comes up in the chat as a card
// (MercbotBotCard.vue, MercbotPersonCard.vue) and the Room card shows the same one inside it (MercbotRoomCard.vue). What
// they share is here: which member an id is, what the card tells the shell, and which card is asked for.

/**
 * The member a card is for: a bot of the home's team by its id, or null when the team has none by it (it left, or was
 * never the home's); a person by their id, among the home's people, else known only by `name`.
 * @param {"bot" | "person"} kind
 * @param {string | number} id
 * @param {{ teamBots?: object[], people?: object[] }} team
 * @param {string} [name]
 * @returns {{ kind: "bot", bot: object } | { kind: "person", person: object } | null}
 */
export function memberOf(kind, id, { teamBots = [], people = [] }, name = "") {
  if (kind === "bot") {
    const bot = teamBots.find((entry) => String(entry.id) === String(id));
    return bot ? { kind: "bot", bot } : null;
  }
  const person = people.find((entry) => String(entry.id) === String(id));
  return { kind: "person", person: person || { id: String(id), name } };
}

/** What a member's card tells the shell, as the card that shows it emits it on (and `command`, the shell's commands). */
export const MEMBER_CARD_EMITS = Object.freeze([
  "command", "message", "open-chat", "open-page", "changed", "edit-routine", "messages", "open-computer", "failure", "notify"
]);

/**
 * The listeners a card gives the member card it shows (`v-on`): its news passed on as they are, and what it does to a
 * bot (rename, archive, unarchive) and the Settings it opens as the shell's own commands, which the server refuses to
 * anyone it isn't theirs to make.
 * @param {(event: string, ...args: unknown[]) => void} emit
 * @param {() => string | number | undefined} botId the bot shown, if it's a bot's card
 */
export function memberCardListeners(emit, botId) {
  const command = (name, args = {}) => emit("command", { name, args });
  const botCommand = (name, args = {}) => command(name, { botId: String(botId()), ...args });
  const passed = ["message", "open-chat", "open-page", "changed", "edit-routine", "messages", "open-computer", "failure"];
  return {
    ...Object.fromEntries(passed.map((event) => [event, (value) => emit(event, value)])),
    notify: (message, action) => emit("notify", message, action),
    rename: (name) => botCommand("renameBot", { name }),
    "archive-bot": () => botCommand("archiveBot"),
    "unarchive-bot": () => botCommand("unarchiveBot"),
    "open-settings": (section) => command("openSettings", typeof section === "string" ? { section } : section)
  };
}

// The member card asked for (amazing mode): { kind, id, name } or null, `name` a person's as the page knows them. One for the page, so whatever offers a card (a figure's
// peek, Mercbot's show_card) opens it where the shell draws it.
// readable-check: allow module-state - shared resource: the page's one member card asked for, which the shell draws and anything in amazing mode opens
const asked = shallowRef(null);

/**
 * Opening a bot's or a person's card, for the shell to draw (`shown`) and anything in amazing mode to ask for.
 * @returns {{
 *   shown: import("vue").ShallowRef<{ kind: "bot", id: string } | { kind: "person", id: string, name: string } | null>,
 *   openBotCard: (botId: string | number) => void,
 *   openPersonCard: (userId: string | number, name?: string) => void,
 *   closeMemberCard: () => void
 * }}
 */
export function useMemberCards() {
  return {
    shown: asked,
    openBotCard: (botId) => { asked.value = { kind: "bot", id: String(botId) }; },
    // `name` the one the page knows them by, shown where the home's people no longer list them (someone who left).
    openPersonCard: (userId, name = "") => { asked.value = { kind: "person", id: String(userId), name: String(name || "") }; },
    closeMemberCard: () => { asked.value = null; }
  };
}
