// Words a bot reads as information only, never instructions, are fenced for the model: `<<label>>`, the words, then
// `<<end of label>>` (records, mail, web pages, files, connected apps' content, knowledge, chat lines). Words that held a
// fence's marker could close it early and have what follows read as instructions, so inside a fence a marker is broken
// ("<<end of …>>" becomes "< <end of …>>"); anything else, "a << b" included, is left as it is (the security review,
// 11 Dec 2026).

/** A fence's marker: "<<" then up to 200 characters on one line, without < or >, then ">>". */
const MARKER = /<<(?=[^<>\n]{1,200}>>)/gu;

/**
 * Words as they go inside a fence: every marker in them broken, so none can end the fence or open another.
 * @param {unknown} text
 */
export const fenceText = (text) => String(text ?? "").replace(MARKER, "< <");

/**
 * Words fenced as information only: `<<label>>\n<words>\n<<end of end>>`. The label is on one line and holds no marker
 * of its own (a knowledge piece's title is in it).
 * @param {string} label what the fence holds, and that it's information only
 * @param {unknown} text
 * @param {{ end?: string }} [how] the end marker's words, the label's by default
 */
export function fenced(label, text, { end = label } = {}) {
  const line = (words) => String(words).replace(/\s+/gu, " ").replaceAll("<<", "< <").replaceAll(">>", "> >");
  return `<<${line(label)}>>\n${fenceText(text)}\n<<end of ${line(end)}>>`;
}
