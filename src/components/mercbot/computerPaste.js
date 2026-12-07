// Pasting into a chat's computer (D-282). The server puts a paste into the computer's browser exactly when its page has
// the focus; with another window in front (the Terminal, an app) the person's page types it on the computer's screen,
// key by key, as the person's own keys are, where only what its keyboard has a key for arrives (measured on a real
// computer, D-282): the letters, digits and signs of plain ASCII, a line end (Return) and a tab (Tab).
// No imports: tests/e2e/computer-paste.spec.ts serves this file to a page as it is.

// The most a paste holds, and the most typed (about 9 seconds' typing); the server holds to both (computerControl.js).
export const PASTE_MOST = 20000;
export const TYPED_MOST = 5000;

// What the computer's keyboard types: printable ASCII, a line end and a tab.
const TYPABLE = /^[\x20-\x7e\n\t]$/u;
const RETURN = 0xff0d;
const TAB = 0xff09;

/** A count of characters, as people read it: "20,000". */
const counted = (count) => count.toLocaleString("en-US");

/** The text with every line end as "\n": a Windows "\r\n" and an old Mac "\r" are each one. */
const lines = (text) => String(text).replace(/\r\n?/gu, "\n");

/**
 * What pasting `text` sends: the text (`typed`: without what the keyboard can't type), how many characters that is,
 * whether anything is left out, and why it's too long ("" when it isn't), counted as the person sees them.
 * @param {string} text
 * @param {{ typed?: boolean }} [how]
 */
export function readPaste(text, { typed = false } = {}) {
  const characters = [...lines(text)];
  const kept = typed ? characters.filter((character) => TYPABLE.test(character)) : characters;
  const most = typed ? TYPED_MOST : PASTE_MOST;
  return {
    text: kept.join(""),
    characters: kept.length,
    leftOut: kept.length < characters.length,
    tooLong: characters.length > most
      ? `That's ${counted(characters.length)} characters; the most you can paste${typed ? " outside the computer's browser" : ""} is ${counted(most)}.`
      : ""
  };
}

/** The keys (X keysyms) that type `text`, which readPaste left typable: a character's own, Return and Tab. */
export function keysymsOf(text) {
  return [...lines(text)].map((character) => (character === "\n" ? RETURN : character === "\t" ? TAB : character.codePointAt(0)));
}

/**
 * Types `text` on noVNC's screen `rfb`, each key pressed and let go. The small picture's screen only watches (its
 * `viewOnly`), though its ticket drives for the person in control: it types for this alone, then watches again.
 */
export function typeOn(rfb, text) {
  const watching = rfb.viewOnly;
  rfb.viewOnly = false;
  try {
    for (const keysym of keysymsOf(text)) rfb.sendKey(keysym, "");
  } finally {
    rfb.viewOnly = watching;
  }
}
