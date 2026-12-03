/**
 * The composer's placeholder while the chat's latest question card is open and waits for the person looking: it
 * invites an answer, in a line short enough for a phone's box when `short`. Otherwise "", so the shell's own line shows
 * (who can read what's written, chatView.js readersLine).
 * @param {{
 *   messages: Array<import("../../types.js").ChatMessage>,
 *   me?: string,
 *   short?: boolean
 * }} state the open chat's messages, the person looking, and whether the box is a phone's
 */
export function composerPlaceholder({ messages, me = "", short = false }) {
  const open = [...messages].reverse().find((message) => message.kind === "choice");
  if (!open || open.body.chosen || open.body.inactive) return "";
  // A card waiting for someone else is theirs to answer (D-46).
  if (open.body.for && String(open.body.for.id) !== String(me)) return "";
  if (open.body.purpose === "bot-name") return short ? "Pick a name, or type" : "Pick a name above, or say whatever's on your mind";
  return short ? "Pick one, or type" : "Pick from the card, or tell me in your own words";
}
