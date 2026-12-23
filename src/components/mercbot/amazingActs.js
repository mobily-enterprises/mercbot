import { shellPreferences } from "./shellPreferences.js";

// Amazing mode's one dispatcher (D-322; plan items 6, 28, 29, 16): everything the person picks in amazing mode is one of
// these actions, by id, run the same way wherever it was picked. A menu tile is its id ("own", "mute"); a drawn thing
// tapped, or its peek's action, is `{ thing, action, place }` (MercbotTappable.vue), a figure's with its `member`, a file
// dropped on a bot with its `files`; the pocket's homes and waiting rooms say which (`slug`, `chatId`). So a tile and a tap
// on its thing are one code path, and each does what Classic's own button does: the shell's commands, its cards and its
// ways of opening things, which the server refuses for anyone it isn't theirs to do.

/**
 * @typedef {{ thing?: string, action: string, place?: object | null, member?: object, files?: File[], slug?: string, chatId?: string, query?: string, entry?: object, line?: string }} Picked
 */

/**
 * The dispatcher: `run(picked)` does what was picked (a menu tile's id, or a Picked), and answers what its action
 * answered; an action nothing runs yet does nothing.
 * @param {{
 *   currentChatId: () => string,
 *   selectChat: (chatId: string) => unknown,
 *   openOwnChat: () => unknown,
 *   openRoomCard: (tab?: string) => void,
 *   cards: Record<string, unknown>,
 *   show: { menu: () => void, rooms: () => void, accounts: () => void, files: (chatId: string) => unknown, find: (query?: string) => void,
 *     ask: (line: string) => unknown },
 *   memberCards: { openBotCard: (botId: string) => void, openPersonCard: (userId: string) => void },
 *   askLeave: () => unknown,
 *   open: Record<string, (...args: any[]) => unknown>,
 *   bots?: () => Array<{ id: string | number, canArchive?: boolean }>
 * }} shell `cards` the shell's amazing cards' state (which shows, and what it shows); `open` the shell's own ways: newChat,
 *   invite, settings, find, command, computer, turnOn, turnOff, stop, home, theme, account, help, and `found` (a place the Find card found,
 *   opened as the search palette opens it); `bots` the home's bots as the Team list has them, whose `canArchive` says
 *   whether the person may change one (its maker, the home's owners and admins), as adding to its knowledge needs
 */
export function amazingActs({ currentChatId, selectChat, openOwnChat, openRoomCard, cards, show, memberCards, askLeave, open, bots = () => [] }) {
  const botOf = (member) => (member?.bot ? String(member.bot.id) : "");
  /** @type {Record<string, (picked: Picked, chatId: string) => unknown>} */
  const acts = {
    // Mercbot: his menu.
    menu: () => show.menu(),
    // The door: back to Mercbot, or into the room it leads to.
    own: () => openOwnChat(),
    goto: ({ place }) => selectChat(String(place.to.id)),
    // The name sign: the Room card; the cabinet: the room's files, on the stage (plan item 22); the clock: its Tasks.
    thisroom: () => openRoomCard(),
    files: (_picked, chatId) => show.files(chatId),
    tasks: () => openRoomCard("tasks"),
    // The notice board: what's pinned in the room.
    pinned: () => { cards.pinned = true; },
    // The remote or the screen: the room's computer, watched or taken over.
    watch: (_picked, chatId) => open.computer({ chatId, control: false }),
    takeover: (_picked, chatId) => open.computer({ chatId, control: true }),
    // Its switch (plan item 12): turned on, or off at once with Undo (computerPower.js).
    turnon: (_picked, chatId) => open.turnOn(chatId),
    turnoff: (_picked, chatId) => open.turnOff(chatId),
    // The lamp.
    mute: (_picked, chatId) => open.command({ name: "mute", args: { chatId } }),
    unmute: (_picked, chatId) => open.command({ name: "unmute", args: { chatId } }),
    // The "+".
    invite: () => open.invite(),
    // Someone standing in the room: their card, a message (a bot's den, a quiet corner with a person), Stop while a bot
    // works, Make leader, Take out (a person only after a confirm card), and a file dropped on a bot as its knowledge.
    card: ({ member }) => (member.bot ? memberCards.openBotCard(botOf(member)) : memberCards.openPersonCard(String(member.userId), member.name)),
    message: ({ member }) => selectChat(member.bot ? `bot:${botOf(member)}` : `person:${member.userId}`),
    stop: (_picked, chatId) => open.stop(chatId),
    leader: ({ member }, chatId) => open.command({ name: "makeLeader", args: { chatId, botId: botOf(member) } }),
    takeout: ({ member }, chatId) => {
      if (member.bot) return open.command({ name: "removeBot", args: { chatId, botId: botOf(member) } });
      cards.confirm = {
        title: `Take ${member.name} out of this room?`,
        label: "Take out",
        command: { name: "removePerson", args: { chatId, userId: String(member.userId) } }
      };
      return undefined;
    },
    // Offered only to someone who may change the bot, as the server checks before a file goes in.
    knowledge: ({ member, files }) => {
      if (!bots().some((bot) => String(bot.id) === botOf(member) && bot.canArchive)) return;
      cards.knowledge = { bot: member.bot, files: [...(files || [])] };
    },
    // The menu's own.
    invitations: () => { cards.invitations = true; },
    find: () => open.find(),
    // Find anything (the menu's, the pocket's, Ctrl+K; Mercbot's show_card find with `query`): the Find card (plan item
    // 39), searching for `query`; a place it found goes where the palette's goes, a person to their card; and Ask Mercbot,
    // when nothing matched, starts the composer with its line.
    search: ({ query }) => show.find(query || ""),
    found: ({ entry }) => (entry.kind === "person" ? memberCards.openPersonCard(String(entry.person.id)) : open.found(entry)),
    ask: ({ line }) => show.ask(line),
    rooms: () => show.rooms(),
    room: () => open.newChat(),
    // Pick apps and Pick your crew, as cards in Mercbot's chat (plan item 13, MercbotSetupCards.vue).
    setup: () => { cards.setup = true; },
    leave: () => askLeave(),
    // Your accounts' card, opened at once (G-9): no words sent as the person, no model turn; each app's one-account
    // card is a tap away there, and Mercbot is still there to ask.
    connect: () => show.accounts(),
    settings: () => open.settings(),
    classic: () => { shellPreferences.mode = "classic"; },
    // The pocket's: a home (a house, or an envelope's invitation), the quick switches, a room waiting, and its tiles.
    home: ({ slug }) => open.home(slug),
    dark: () => open.theme(),
    waiting: ({ chatId }) => selectChat(String(chatId)),
    people: () => { cards.people = true; },
    you: () => open.account(),
    notifications: () => { cards.notifications = true; },
    help: () => open.help(),
    homefiles: () => { cards.homeFiles = true; },
    extra: ({ entry }) => { cards.extra = entry; }
  };
  /** @param {string | Picked} picked */
  return function run(picked) {
    const chosen = typeof picked === "string" ? { action: picked } : picked;
    if (!Object.hasOwn(acts, chosen.action)) return undefined;
    return acts[chosen.action](chosen, String(chosen.place?.chat?.id ?? currentChatId()));
  };
}
