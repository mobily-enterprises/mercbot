// A goal that thinks without acting stops (D-325, the owner, 21 Dec 2026): in chat 180 a layout request ran round after
// round, each step thinking past its output limit before any tool call, each saying it would carry on. A goal round that
// stopped unfinished without running a tool, right after a reply of the same bot that ran none either, pauses its goal
// and tells the person, whose next message carries it on (goals' resume).

/** What the bot says instead of "carrying on" when its goal pauses so. */
export const STALLED = "I've thought this through twice without making a change, so I've stopped working on it in the background. " +
  "Tell me to carry on, or ask for one change at a time, and I'll pick it up from here.";

/** Whether a reply's stored steps ran a tool. */
export const ranTools = (transcript) =>
  (transcript || []).some((step) => Array.isArray(step.content) && step.content.some((part) => part.type === "tool-call"));

/**
 * Whether this turn stalls its goal: a goal round, unfinished, that ran no tool, after the bot's previous reply in the
 * chat (`history`, as the turn read it) ran none either.
 * @param {{ goalTurn: boolean, unfinished: string, transcript: object[], history: object[], botId: string }} turn
 */
export function stallsGoal({ goalTurn, unfinished, transcript, history, botId }) {
  if (!goalTurn || !unfinished || ranTools(transcript)) return false;
  const previous = [...history].reverse()
    .find((message) => message.role === "bot" && message.kind === "text" && String(message.authorBotId) === String(botId));
  return Array.isArray(previous?.body?.transcript) && !ranTools(previous.body.transcript);
}
