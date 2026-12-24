// What the person whose turn it is said: their latest message in the chat, and their pick on a question card since it.
// `personAsked` on a tool's input is the model's own claim, and text the bot read in the same turn (an email, a page, a
// file) can make it; an action that reaches someone the person names counts as asked only when those words name them
// (D-311, the security review, 23 Dec 2026).

/**
 * The person's latest message in this chat, and their pick on a question card since it, if any. Only what the person
 * the turn works for wrote counts, in a chat with others (R4).
 * @param {{ turns: { latestMessage: Function }, conversationId: string, userId: string, call: object }} where
 * @returns {Promise<{ said: string, picked: object | null }>}
 */
export async function latestWords({ turns, conversationId, userId, call }) {
  const latest = await turns.latestMessage(conversationId, { role: "user", kind: "text", authorUserId: String(userId) }, call);
  const picked = await turns.latestMessage(conversationId, { kind: "choice", answeredQuestion: true, ...(latest ? { afterId: String(latest.id) } : {}) }, call);
  return { said: String(latest?.body?.text || ""), picked };
}

/** `word` standing whole in `words`: never inside a longer address or name ("kim@example.com" in "joakim@example.com"). */
const standsIn = (words, word) =>
  new RegExp(`(?<![\\p{L}\\p{N}_.+@-])${word.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?![\\p{L}\\p{N}_@-]|\\.[\\p{L}\\p{N}])`, "u").test(words);

/**
 * Whether the person's latest words name every one of `named` (addresses, an assignee), case aside, each whole: an
 * address inside a longer one names someone else. Nothing to name is never named: an action whose `named` answers []
 * counts as asked only on the person's yes on its card.
 * @param {{ said: string, picked: object | null }} words latestWords' answer
 * @param {string[]} named
 */
export function namesEvery({ said, picked }, named) {
  const words = `${said} ${[].concat(picked?.body?.chosen ?? []).join(" ")}`.toLowerCase();
  const wanted = named.map((word) => String(word ?? "").trim().toLowerCase());
  return wanted.length > 0 && wanted.every((word) => word && standsIn(words, word));
}

/** The addresses in a recipients field, given as a list or as one line ("a@x.com, b@y.com"). */
export const addressesIn = (value) =>
  [].concat(value ?? []).flatMap((entry) => String(entry).split(/[\s,;]+/u)).filter(Boolean);
