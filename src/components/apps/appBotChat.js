import { openStream } from "@/components/mercbot/eventStream.js";
import { homePath } from "@/components/mercbot/homeApi.js";
import { inviteChoices } from "@/components/mercbot/chatMenus.js";

// An app's chat with its bot (D-147): when the app offers it, what the chat suggests asking, what goes with a message,
// and the news its button shows.

// readable-check: allow module-state - shared resource: the page's one stream of chat news, which the app's frame and its open chat both follow
const news = { source: null, path: "", followers: new Set() };

/**
 * The chats whose messages change, as the home's event stream tells this page (useChatEvents' "messages"): `onNews(chatId)`
 * hears each, and `onWorking` each bot starting or stopping work in a chat (its "working": `{ chatId, botId,
 * working, status }`, `status` the step the bot names now, "" for none). One stream a page, however many follow it (the frame's unread dot and its open chat), closed once none
 * does. Answers the stop.
 * @param {(chatId: string) => void} onNews
 * @param {(work: { chatId: string, botId: string, working: boolean, status: string }) => void} [onWorking]
 */
export function followChatNews(onNews, onWorking = () => {}) {
  const path = homePath("/bot-events");
  if (news.source && news.path !== path) news.source.close();
  if (!news.source || news.path !== path) {
    const source = openStream(path, {
      messages: (event) => {
        const chatId = String(JSON.parse(event.data).chatId);
        for (const follower of [...news.followers]) follower.onNews(chatId);
      },
      working: (event) => {
        const { chatId, botId, working, status } = JSON.parse(event.data);
        const work = { chatId: String(chatId), botId: String(botId), working: Boolean(working), status: typeof status === "string" ? status : "" };
        for (const follower of [...news.followers]) follower.onWorking(work);
      }
    });
    Object.assign(news, { source, path });
  }
  const follower = { onNews, onWorking };
  news.followers.add(follower);
  return () => {
    if (!news.followers.delete(follower) || news.followers.size) return;
    news.source?.close();
    news.source = null;
  };
}

/**
 * Whether the app's frame offers its chat: a live app (published, not a draft's preview, which has the Builder's chat)
 * with a bot to talk to, never a view, which only shows.
 * @param {{ app?: { kind?: string }, definition?: object | null, bot?: object | null } | null} loaded what the frame read
 * @param {"live" | "draft"} version
 */
export const offersChat = (loaded, version) =>
  Boolean(loaded?.bot && loaded.definition && loaded.app?.kind !== "view" && version === "live");

const size = (value) => {
  const lines = value.split("\n").length;
  if (lines > 1) return `${lines} lines`;
  return `${value.length} ${value.length === 1 ? "character" : "characters"}`;
};
// The most fields the note names; the rest are counted.
const NAMED_FIELDS = 3;

/**
 * What goes with the next message, in one quiet line over the message box (the person, 28 Nov): the screen, the record
 * open and each field with something typed in it, by label and size, never its text: "Sees: Lesson · Doubles · Your
 * answer (12 lines)". "" with nothing to see.
 * @param {ReturnType<typeof import("@local/bots/shared/onScreen").cleanSnapshot>} snapshot
 */
export function seesLine(snapshot) {
  if (!snapshot) return "";
  const record = snapshot.record ? snapshot.record.title || `${snapshot.record.table} #${snapshot.record.id}` : "";
  const typed = snapshot.forms.flatMap((form) => form.fields).filter((field) => field.value !== "").map((field) => `${field.label} (${size(field.value)})`);
  const more = typed.length > NAMED_FIELDS ? ` and ${typed.length - NAMED_FIELDS} more` : "";
  const parts = [snapshot.screen.title, record, ...typed.slice(0, NAMED_FIELDS)].filter(Boolean);
  return `Sees: ${parts.join(" · ")}${more}`;
}

/** The questions shown as chips under the chat: the screen's, while the message box is empty. */
export const chipsFor = (draft, suggestions) => (String(draft || "").trim() ? [] : [...(suggestions || [])]);

// The most other bots an app's chat takes besides its own (the server's APP_CHAT_GUESTS, chatInvites.js).
export const GUEST_LIMIT = 2;

/** The bots in an app's chat besides the app's own, in the order they joined: shown beside it, each one taken out by its ×. */
export const guestsOf = (chat, appBotId) => (chat?.bots || []).filter((bot) => String(bot.botId) !== String(appBotId));

/** The home's bots the + offers for an app's chat: Invite's bots (active ones not in it yet, by name), without people. */
export const guestChoices = (chat, homeBots) => inviteChoices(chat || {}, { people: [], bots: homeBots || [], me: "" }).map((choice) => choice.bot);

/** The header's line: what the bot sees, and who else is in the chat once another bot is. */
export function headLine(guests) {
  const seen = "Sees what's on your screen as you write.";
  if (!guests.length) return `${seen} Only you see this chat.`;
  const names = guests.map((guest) => guest.name);
  return `${seen} ${names.join(" and ")} ${names.length === 1 ? "is" : "are"} in this chat too.`;
}
