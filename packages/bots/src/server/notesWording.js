// A template's or routine's words about an "X notes" document in /files/chat, reworded for the bot's own notes
// (D-305): what home templates written before D-305, and the routines their bots made, still say. The library's
// templates were reworded by hand; the migration that rewords the home's own (20270131120000_notes_documents_to_notes)
// reads this one map, and its test checks the result against templates.js' notesFileProblems, the check a template is
// saved with. Each rule runs once, in order, the specific ones first.

// The name of a notes document as templates wrote it, quoted plainly or as JSON inside a skill's text.
const QUOTE = String.raw`\\?"`;
const NAMED = String.raw`${QUOTE}[^"\\]{1,60} notes${QUOTE} document`;
const IN_CHAT = String.raw`(?: in /files/chat)?`;

/** @type {ReadonlyArray<readonly [RegExp, string]>} */
const RULES = Object.freeze([
  // "Keep these facts in the "X notes" document in /files/chat" (and "every fact you learn").
  [new RegExp(String.raw`\bKeep (?:these facts|every fact you learn|the key facts|the other facts) in the ${NAMED}${IN_CHAT}`, "gu"), "Remember every fact you learn"],
  // "Write each answer in …, one line per fact," and "Save each fact in … as soon as you learn it, one line per fact,".
  [new RegExp(String.raw`\b(?:Write|Save) each (answer|fact|rule) in the ${NAMED}${IN_CHAT}(?: as soon as you learn it)?, one line per (?:fact|rule)`, "gu"),
    "Remember each $1 as soon as you learn it (remember), one fact a note"],
  [/\bRead the notes before every piece of work(?:, routine runs included)?\./gu, "Check your notes before every piece of work."],
  [new RegExp(String.raw`\bRead what the ${NAMED} says\b`, "gu"), "Check what your notes say"],
  [new RegExp(String.raw`\bread what the ${NAMED} says\b`, "gu"), "check what your notes say"],
  [new RegExp(String.raw`\bRead the ${NAMED}${IN_CHAT}`, "gu"), "Check your notes"],
  [new RegExp(String.raw`\bread the ${NAMED}${IN_CHAT}`, "gu"), "check your notes"],
  [new RegExp(String.raw`\b[Uu]se the ${NAMED}${IN_CHAT}`, "gu"), (found) => (found[0] === "U" ? "Use your notes" : "use your notes")],
  [new RegExp(String.raw`\b[Tt]he ${NAMED}${IN_CHAT}`, "gu"), (found) => (found[0] === "T" ? "Your notes" : "your notes")]
]);

/**
 * `text` with every mention of a notes document reworded for the bot's own notes; unchanged when it has none.
 * @param {string} text
 */
export function withoutNotesDocuments(text) {
  let words = String(text ?? "");
  for (const [rule, replacement] of RULES) words = words.replace(rule, replacement);
  return words;
}
