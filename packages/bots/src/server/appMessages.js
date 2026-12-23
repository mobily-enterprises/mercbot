import { resolveWorkspaceScopeValue } from "@jskit-ai/resource-runtime/server";
import { MAIL } from "./mailTools.js";
import { keptByConnector, keptFrom, sendOrSimulate } from "./connectedApps.js";
import { AppConnectedError } from "./appConnected.js";

// What apps send without a button press (D-137): a notice to the home's members, as a message from the home's main bot
// in each one's own chat with it (unread for them, and on their devices as any message is), and an email from one of the
// home's connected mailboxes (Gmail, Outlook or Email) that the app's owners and admins chose. The apps decide whether an app
// may send at all and count what it sends (appSending.js); here it is only made. A test or staging copy logs an email
// instead of sending it (D-69). An app's script also tells one person something in their own chat with the app's bot
// (D-147, chat.tell), which they answer there.

/**
 * @param {object} dependencies
 * @param {import("./types.js").BotRecords} dependencies.records
 * @param {import("@local/integrations/server/types").Integrations} dependencies.integrations
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} dependencies.env
 * @param {(reason: string) => object} dependencies.systemContext the bots'
 * @param {import("@local/notices/server/types").Notices} dependencies.notices a person's open pages hear of a message
 */
export function createAppMessages({ records, integrations, env, systemContext, notices }) {
  /** The home's connected mailboxes an app may send from, as its owners and admins choose one: { id, app, address }. */
  async function mailboxes(call) {
    const accounts = await integrations.reachableAccounts(call, { pluginIds: Object.keys(MAIL), status: "connected" });
    return accounts.map((account) => ({ id: String(account.id), app: account.pluginId, address: account.label || account.name || "" }));
  }

  /** The one account `account` names, as the call reaches it, or null when the home has none by that id. */
  const accountNamed = (account, call) => integrations.reachableAccount(String(account), call).catch((error) => {
    if (error?.statusCode === 404) return null;
    throw error;
  });

  /** The home's members now, whom a notice may reach. */
  const members = (call) => records.chats.everyoneIn(call);

  /** The home's owners and admins, whom a notice "to owners" reaches. */
  const managers = (call) => records.chats.managersIn(call);

  /**
   * A notice to each of `userIds` (members of the call's home): the home's main bot says `text` in their chat with it,
   * made on first use. The same statements for every member at once, however many: their chats found or made together,
   * the notices written together, and each member's open pages told of their chat in one publish. Answers how many it
   * reached.
   */
  async function notifyMembers(call, { userIds, text }) {
    const home = resolveWorkspaceScopeValue(call?.context);
    const main = await records.directory.liveMainBot(call);
    if (!main) throw new AppConnectedError("This home has no main bot to send the notice through.", "apps_notify_no_bot");
    const asHome = { context: systemContext("an app's notice to the home's members, from its main bot").forWorkspace(home) };
    const chats = await records.chats.directsWith(String(main.id), userIds.map(String), asHome);
    await records.messages.appendEach(
      userIds.map((userId) => ({ chatId: chats.get(String(userId)), kind: "text", role: "bot", authorBotId: String(main.id), body: { text } })),
      asHome
    );
    // Written already, so a failure to tell leaves it to their pages' next read rather than failing the notice.
    await notices.publishMany("bots", userIds.map((userId) => ({ keys: [String(userId)], event: { type: "messages", chatId: String(chats.get(String(userId))) } })))
      .catch((error) => console.warn("Telling members' pages of an app's notice failed; they see it on their next read.", error));
    return userIds.length;
  }

  /**
   * A message to one person of the call's home from an app's script (D-147): the app's bot (`botId`, the apps' choice)
   * says `text` in the person's own chat with it, made the first time (records.chats.appBotChat), unread for them, and
   * their open pages hear of it. Answers the chat's id.
   */
  async function tellPerson(call, { appId, title, botId, userId, text }) {
    const home = resolveWorkspaceScopeValue(call?.context);
    const asPerson = { context: systemContext("an app's script tells a person in their chat with the app's bot").forWorkspace(home, { actorId: String(userId) }) };
    const chat = await records.chats.appBotChat({ appId: String(appId), botId: String(botId), title }, asPerson);
    await records.messages.append(String(chat.id), [{ kind: "text", role: "bot", authorBotId: String(botId), body: { text } }], asPerson);
    await notices.publishEach("bots", [String(userId)], { type: "messages", chatId: String(chat.id) });
    return String(chat.id);
  }

  /**
   * An email from the mailbox `account` (one of mailboxes'), to `to`: sent in a live copy, logged in a test copy. `writer`
   * is the person it goes out for: a job's own person (who saved it or switched it on), a member submitting a form, none
   * for a public form's visitor. A mailbox its connector keeps for themselves sends only for them (connectedApps.js
   * keptFrom): anyone else's is refused in the sentence naming the connector, before anything is sent.
   */
  async function sendEmail(call, { account, to, subject, text, writer = "" }) {
    // The one mailbox it names, read alone, never the home's every account.
    const entry = await accountNamed(account, call);
    if (!entry || !MAIL[entry.pluginId] || entry.status !== "connected") {
      throw new AppConnectedError("The mailbox chosen for this app isn't connected any more: an owner or admin chooses another in the app's Logic tab.", "apps_email_mailbox_gone");
    }
    if (keptFrom(entry, String(writer || ""))) {
      throw new AppConnectedError((await keptByConnector({ integrations, call }, entry)).message, "apps_email_mailbox_kept");
    }
    // The mailbox by its address, as mailboxes() names it: its label, or the name it was given when it has none.
    const from = entry.label || entry.name;
    const effect = { kind: "email", summary: `"${subject}" from ${from} to ${to.join(", ")}`, details: { from, to } };
    return sendOrSimulate({ env }, effect, async () => {
      const token = await integrations.connections.accessToken(entry.id, call);
      return MAIL[entry.pluginId].sendEmail({ token: token.accessToken, fetch: token.fetch }, { to, subject, text });
    });
  }

  return Object.freeze({
    mailboxes,
    members,
    managers,
    notifyMembers,
    tellPerson,
    sendEmail
  });
}
