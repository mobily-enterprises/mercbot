// One live screen of a chat's computer (D-187, D-197): while its bots work, under the status line, so the person
// watches the work as the chat moves on; otherwise in the chat's newest "Your turn" card. Older cards fold to their row.

/**
 * The "Your turn" card that shows the chat's computer live: the newest open one, unless a bot is working now, when the
 * screen is under the status line instead. Answers its message id in a set, empty when none does.
 * @param {Array<{ id: string | number, kind?: string, body?: { status?: string } }>} messages oldest first
 * @param {boolean} working whether a bot in the chat is working now
 */
export function liveHandovers(messages, working) {
  if (working) return new Set();
  const newest = messages.findLast((message) => message.kind === "handover" && message.body?.status === "pending");
  return new Set(newest ? [String(newest.id)] : []);
}
