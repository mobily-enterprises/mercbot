// What a bot's reply on its run (botReplies.js replyOnRun) is asked, besides the person's message itself: a reply carried
// on after its server stopped (D-48), a connect follow-up (D-77), a held computer's warning (D-153), a message that
// arrived while it was busy, a call it may pass on (D-129), or another bot's mention or brief (R3).
import { askedByBotPrompt } from "./botTalk.js";
import { UNCALLED } from "./joiningIn.js";

/** What the bot is told when the app it was waiting for is connected. */
const connectedPrompt = ({ app, task }) =>
  `(${app} is connected now: the person signed in from your card. Finish what you said you'd do once it was: ${task}. ` +
  `Do it now with your ${app} tools, unless the chat above shows it's already done or no longer wanted, and tell the person briefly.)`;

/**
 * What a bot is told when its held computer is about to sleep (D-153): what goes, where to keep what it needs (its reply
 * or its job notes), and what to tell the person.
 */
const holdEndingPrompt = (task) =>
  `(Your computer goes to sleep in 5 minutes. You left your screen for the person an hour ago ("${task}"), and they ` +
  "haven't answered yet. When it sleeps, everything open on it is gone: its tabs, what's typed into forms, that page. " +
  "Read what you'll need from your screen now (open_web_page on the page that's open), then keep it: write it into your " +
  "reply, such as a draft's words, or keep it with keep_notes. Tell the person briefly that your screen goes to sleep in " +
  "5 minutes, what you kept, and that you'll set it up again whenever they ask.)";

/**
 * The prompt of a reply on its run, from its input. A message that arrived while the bot was busy is named, so the
 * reply answers it, not the one before it.
 * @param {{ resume?: { prompt?: string }, connected?: { app: string, task: string }, holdEnding?: string,
 *   waiting?: string, mayPass?: boolean, brief?: boolean, followUp?: boolean, botAsked?: { name?: string } }} input
 */
export function replyPrompt(input) {
  if (input.resume) return input.resume.prompt || "";
  if (input.connected) return connectedPrompt(input.connected);
  if (input.holdEnding) return holdEndingPrompt(input.holdEnding);
  if (input.waiting) {
    return `(The message "${input.waiting}" arrived while you were busy with the one ` +
      `before, so it hasn't been answered yet. ${input.mayPass ? UNCALLED : "Answer it now."})`;
  }
  return input.mayPass ? `(${UNCALLED})` : askedByBotPrompt(input);
}
