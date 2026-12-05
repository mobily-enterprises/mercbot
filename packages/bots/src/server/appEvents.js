import { webLink } from "./botActions.js";

// Events from the apps that tell of them as they happen (D-265: a Vibe64 workspace's session asking the person
// something, or a release published), as integrations' event streams hear them: each goes to the person who connected
// the account, as a line from the home's main bot in their own chat with it, made the first time. It is unread for them
// and reaches their devices as any bot's message does (D-133), and its link opens the app's own page. A bot reading the
// chat later gets the event's detail, marked as the app's words.

/**
 * @param {object} dependencies
 * @param {import("./types.js").BotRecords} dependencies.records
 * @param {(reason: string) => object} dependencies.systemContext the bots'
 * @param {import("@local/notices/server/types").Notices} dependencies.notices the person's open pages hear of it
 */
export function createAppEvents({ records, systemContext, notices }) {
  /**
   * Tells the person who connected the account of one event: `{ account: { workspaceId, userId }, app: { id, name },
   * kind, text, link, detail }`, kind "event" or "request" (the app asks them something on its page). Answers true once
   * it's in their chat.
   * @param {{ account: { workspaceId: string, userId: string }, app: { id: string, name: string }, kind: string, text: string, link?: string | null, detail: string }} event
   */
  async function deliver({ account, app, kind, text, link = null, detail }) {
    const asPerson = {
      context: systemContext("tell a person of an event from an app they connected, in their chat with the home's main bot")
        .forWorkspaceUser(String(account.workspaceId), String(account.userId), { actorId: String(account.userId) })
    };
    const main = await records.directory.ensureMainBot(asPerson);
    const chat = await records.chats.direct(String(main.id), asPerson);
    // Only a web address becomes the button; any other (javascript:, data:) is left off, its words kept (botActions.js webLink).
    const shown = webLink(link);
    const button = shown ? { link: shown, linkText: kind === "request" ? `Answer on ${app.name}` : `Open ${app.name}`, app: app.id } : {};
    await records.messages.append(String(chat.id), [{ kind: "event", role: "bot", authorBotId: String(main.id), body: { text, detail, ...button } }], asPerson);
    await notices.publishEach("bots", [String(account.userId)], { type: "messages", chatId: String(chat.id) });
    return true;
  }

  return Object.freeze({ deliver });
}
