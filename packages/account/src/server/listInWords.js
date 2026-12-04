/**
 * Things named in a line as people say them: "A", "A and B", "A, B and C", or with "or" (`joined`) "A, B or C"; "" for
 * none.
 * @param {string[]} items
 * @param {"and" | "or"} [joined]
 */
export const listInWords = (items, joined = "and") =>
  (items.length > 1 ? `${items.slice(0, -1).join(", ")} ${joined} ${items.at(-1)}` : items[0] ?? "");
