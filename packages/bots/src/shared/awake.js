// Bots awake in a chat whose bots don't join in (D-174). Off, a bot speaks only when called; once it has answered a
// person there, it listens as if the switch were on for AWAKE_MS after that reply, and is asleep again after. The server
// decides who a message is for with it (addressedBots.js), and the page shows a sleeping bot with it (asleepNote.js).

/** How long a bot listens in a chat whose bots don't join in, after its latest reply to a person there. */
export const AWAKE_MINUTES = 30;
export const AWAKE_MS = AWAKE_MINUTES * 60 * 1000;

/**
 * Whether a message is a bot's reply to a person, which wakes it: not a reply to a bot, a hand-back line, a routine's or
 * a discussion's (as talkingWith reads them, D-156).
 * @param {{ role?: string, authorBotId?: string | number | null, body?: object | null }} message
 */
export function wakesBot(message) {
  const body = message?.body || {};
  return message?.role === "bot" && message.authorBotId != null && Number(body.answers) > 0 &&
    !body.answersBot && !body.handBack && !body.routine && !body.discussion;
}

/**
 * Each bot's latest reply to a person among some messages: bot id → { id, at } (the reply's message id, and when it was
 * written in ms), which ends AWAKE_MS later.
 * @param {Array<{ id: string | number, role?: string, authorBotId?: string | number | null, createdAt?: string | Date, body?: object }>} messages
 */
export function latestReplies(messages) {
  const latest = new Map();
  for (const message of messages || []) {
    if (!wakesBot(message)) continue;
    const at = new Date(message.createdAt).getTime();
    if (!Number.isFinite(at)) continue;
    const id = String(message.authorBotId);
    if (!latest.has(id) || latest.get(id).at < at) latest.set(id, { id: String(message.id), at });
  }
  return latest;
}

/**
 * The bots awake at `now` among some messages: the ids of those whose latest reply to a person is under AWAKE_MS old.
 * @param {Parameters<typeof latestReplies>[0]} messages
 * @param {number} now ms
 */
export function awakeBots(messages, now) {
  return new Set([...latestReplies(messages)].filter(([, reply]) => now - reply.at < AWAKE_MS).map(([id]) => id));
}
