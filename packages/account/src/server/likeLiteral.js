/**
 * Text for a LIKE or ILIKE pattern, taken as written: its wildcards (% and _) and the escape character (\) match
 * themselves.
 * @param {unknown} text
 */
export const likeLiteral = (text) => String(text).replace(/[\\%_]/gu, "\\$&");
