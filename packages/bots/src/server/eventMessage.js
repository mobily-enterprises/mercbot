/**
 * The chat's event line for a change a tool made ("Archived 2 emails"), with the detail the bot
 * is told and the result it gets back.
 * @param {string} text
 * @param {string} detail
 * @param {object} [result]
 */
export const eventMessage = (text, detail, result) => ({ kind: "event", role: "system", body: { text, detail }, result });

/**
 * Things named in a line as people say them: "A", "A and B", "A, B and C".
 * @param {string[]} items
 */
export const listInWords = (items) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items[0] ?? "");
