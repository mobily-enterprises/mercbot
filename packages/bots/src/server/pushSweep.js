import { startWakeLoop } from "@local/notices/server/wakeLoop";
import { plainText } from "./botRows.js";
import { PUSH_DELAY_MS } from "./records/pushQueueRepository.js";

// Sending people the notifications their chats queued (D-133): when one's time comes, a serving server takes those
// whose time has come, once across servers, and sends each one still unread to its person's devices through JSKIT's
// push-core (D-262), which follows their settings (that kind on, outside their quiet hours, the message's text or the
// kind's own words). A chat's notifications share a group, so a newer one replaces the one before on the device, and
// carry the person's unread count for the app's icon. The sweep sleeps until the queue's first due time, at most a minute
// (wakeLoop.js, D-222); news of a chat's new messages (the "bots" notices), which may have queued one, has it look
// PUSH_DELAY_MS later, when that one falls due.

const BATCH = 100;
// A sweep takes at most this many batches; what's left waits a second for the next.
const BATCHES_A_SWEEP = 20;
const TEXT_CHARS = 160;
/** What a notification says when its text isn't shown, or a message has none, by its kind. */
export const WITHOUT_TEXT = Object.freeze({ results: "New result from a routine or watch", waiting: "Waiting for your answer", messages: "New message" });

/**
 * A message's words for a notification: its text, its question or its line, on one line and short. A text's mentions
 * are markers, read as the names kept on the message, as the chat list reads them (D-114); the other fields never hold one.
 */
export function noteText(message) {
  const body = message.body || {};
  const words = [plainText(body.text, body.mentions, body.mentionedPeople), body.question, body.title, body.name, body.detail]
    .find((value) => typeof value === "string" && value.trim());
  const line = String(words || "").replace(/\s+/gu, " ").trim();
  return line.length > TEXT_CHARS ? `${line.slice(0, TEXT_CHARS - 1)}…` : line;
}

/**
 * @param {object} dependencies
 * @param {import("./types.js").BotRecords} dependencies.records
 * @param {{ listByIds: (ids: string[], options?: object) => Promise<Array<{ id: string, slug: string }>> }} dependencies.workspaces
 * @param {import("@jskit-ai/push-core/server/types").Push} dependencies.push push-core's
 * @param {(reason: string) => object} dependencies.systemContext the bots' system context
 */
export function createPushSweep({ records, workspaces, push, systemContext }) {
  /**
   * One sweep: every notification due, a batch at a time, until a batch comes back short (at most BATCHES_A_SWEEP
   * batches, the rest at the next sweep), so the queue never falls behind how fast it fills. Answers what push-core
   * did with them, added up: devices sent to, forgotten as gone, and skipped by people's settings. A batch whose sending
   * fails (push-core, or a read for it) is put back, due a minute later, and the sweep fails, which the loop logs.
   */
  async function sweepOnce() {
    const total = { sent: 0, gone: 0, skipped: 0 };
    for (let batch = 0; batch < BATCHES_A_SWEEP; batch += 1) {
      const { due, claimed } = await records.pushQueue.takeDue(BATCH);
      let done;
      try {
        done = await sendBatch(due);
      } catch (error) {
        // Taken out of the queue to be sent, a batch that couldn't be is put back for a later sweep (D-15, D-19).
        await records.pushQueue.putBack(due).catch((putting) =>
          console.warn(`Putting back ${due.length} notification(s) a sweep couldn't send failed, so they're lost: ${putting?.message || putting}`));
        throw error;
      }
      for (const key of Object.keys(total)) total[key] += done[key];
      if (claimed < BATCH) break;
    }
    return total;
  }

  /** One batch of due notifications, the ones still unread, sent in one go. */
  async function sendBatch(due) {
    const none = { sent: 0, gone: 0, skipped: 0 };
    if (!due.length) return none;
    const pending = await records.pushQueue.stillUnread(due);
    if (!pending.length) return none;
    const options = { context: systemContext("read the names of the bots and people notifications name, in every home") };
    const idsOf = (pick) => [...new Set(pending.flatMap(pick).filter((id) => id != null).map(String))];
    const botIds = idsOf((note) => [note.chat.directBotId, note.message.authorBotId, note.message.body?.askedBy?.botId]);
    const personIds = idsOf((note) => [note.chat.directUserId, note.chat.directPersonId, note.message.authorUserId]);
    const [bots, names, homes] = await Promise.all([
      records.bots.byIds(botIds, options),
      records.chats.names(personIds, options),
      // The links notifications open name their home: every home of the batch, in one read.
      workspaces.listByIds(idsOf((note) => [note.workspaceId]), { context: systemContext("read homes' addresses for their notifications") })
    ]);
    const botName = new Map(bots.map((bot) => [String(bot.id), bot.name]));
    const slugOf = new Map(homes.map((home) => [String(home.id), home.slug]));
    // Two people's direct chat is named after the other one: the pair is kept lower id first (directUserId).
    const otherPerson = ({ chat, userId }) => (String(chat.directPersonId) === String(userId) ? chat.directUserId : chat.directPersonId);
    const notifications = [];
    for (const note of pending) {
      const slug = slugOf.get(String(note.workspaceId));
      if (!slug) continue;
      const { authorBotId, authorUserId } = note.message;
      // An asked bot's line (O22) names the bot that asked it, as the chat does: "Learner, asked by Mercbot".
      const askedBy = note.message.body?.askedBy;
      const bot = authorBotId != null ? botName.get(String(authorBotId)) : null;
      const asker = askedBy ? botName.get(String(askedBy.botId)) || askedBy.name : "";
      const who = authorBotId != null ? (bot && asker ? `${bot}, asked by ${asker}` : bot) : names.get(String(authorUserId));
      const direct = note.chat.directPersonId != null ? names.get(String(otherPerson(note))) : null;
      const place = note.chat.title || botName.get(String(note.chat.directBotId)) || direct || "Mercbot";
      notifications.push({
        userIds: [String(note.userId)],
        kind: note.kind,
        title: note.chat.title && who ? `${who} in ${place}` : place,
        body: noteText(note.message) || WITHOUT_TEXT[note.kind],
        hiddenBody: WITHOUT_TEXT[note.kind],
        url: `/w/${encodeURIComponent(slug)}?chat=${encodeURIComponent(String(note.chatId))}`,
        group: `chat-${note.chatId}`,
        // On an Android phone, the kind's own channel (config.push.android.channels).
        channel: note.kind,
        ...(Number.isFinite(note.unread) ? { badge: note.unread } : {})
      });
    }
    if (!notifications.length) return none;
    const { sent, gone, skipped } = await push.sendEach(notifications);
    return { sent, gone, skipped };
  }

  /**
   * Sweeps when a notification falls due until drained; a failed sweep is logged and the next one tries again.
   * @param {import("@local/notices/server/types").Notices} notices the chats' news, which wakes it
   */
  function start(notices) {
    const loop = startWakeLoop({
      look: async () => {
        await sweepOnce();
        return records.pushQueue.nextDue();
      },
      failed: (error) => console.warn("Sending notifications failed; the next sweep tries again.", error)
    });
    // A chat's new message may have queued a notification, due PUSH_DELAY_MS after it was written.
    const unsubscribe = notices.subscribeAll("bots", () => loop.wakeAt(Date.now() + PUSH_DELAY_MS));
    return Object.freeze({
      async drain() {
        unsubscribe();
        await loop.stop();
      }
    });
  }

  return Object.freeze({
    sweepOnce,
    start
  });
}
