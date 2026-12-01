// One live screen of each bot's computer in a chat (D-187): while a bot works, under the status line, so the person
// watches it work as the chat moves on; otherwise in its newest "Your turn" card. Older cards fold to their row.

/**
 * The "Your turn" cards that show their bot's computer live: each bot's newest open one, unless the bot is working now,
 * when its screen is under the status line instead. Answers their message ids.
 * @param {Array<{ id: string | number, kind?: string, authorBotId?: string | number | null, body?: { status?: string } }>} messages oldest first
 * @param {Array<string | number>} working the ids of the bots working now
 */
export function liveHandovers(messages, working) {
  const busy = new Set(working.map(String));
  const newest = new Map();
  for (const message of messages) {
    if (message.kind === "handover" && message.body?.status === "pending" && message.authorBotId != null) {
      newest.set(String(message.authorBotId), String(message.id));
    }
  }
  return new Set([...newest].filter(([botId]) => !busy.has(botId)).map(([, id]) => id));
}
