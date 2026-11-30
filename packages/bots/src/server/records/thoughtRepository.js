import { appEnvironment } from "@jskit-ai/kernel/shared/support/appEnvironment";

// What a bot thought at each step of a reply (D-178): the provider's reasoning, which the agent loop passes back to the
// model within the reply and leaves out of its stored transcript. Kept outside production only, beside the chat (never
// in its messages, so a chat reads no faster or slower), to read how a bot worked: why it chose what it did.

/** Whether this copy keeps its bots' thoughts: development, test and staging do; production never does. */
export const keepsThoughts = (env) => appEnvironment(env) !== "production";

/** The keeper a copy that keeps no thoughts (production) hands its replies. */
export const NO_THOUGHTS = Object.freeze({ keep: async () => {} });

/**
 * A reply's `onReasoning`: each step's reasoning kept with its number within the reply, across its passes; a thought
 * that can't be kept is logged, never the reply's failure.
 * @param {{ keep: (seat: any, step: number, text: string) => Promise<void> }} thoughts
 * @param {any} seat the bot in its chat
 * @param {string} name the bot's name, for the log
 */
export function thinker(thoughts, seat, name) {
  let step = 0;
  return (text) => thoughts.keep(seat, (step += 1), text).catch((error) => console.error(`Keeping ${name}'s thought: ${error?.message || error}`));
}

/**
 * @param {{ resources: Record<string, any>, systemContext: (reason: string) => any }} dependencies
 */
export function createThoughtRepository({ resources, systemContext }) {
  const { botThoughts } = resources;
  const context = systemContext("keep what a bot thought at each step of its reply, outside production, to read how it worked");

  /**
   * Keeps one step's thought of a bot's reply in a chat.
   * @param {{ workspace_id: string | number, id: string | number, chat_id: string | number }} seat the bot in the chat
   * @param {number} step the step's number within the reply, from 1
   * @param {string} text its reasoning
   */
  async function keep(seat, step, text) {
    const home = { context: context.forWorkspace(String(seat.workspace_id)) };
    await botThoughts.create(
      { workspaceId: String(seat.workspace_id), botId: String(seat.id), chatId: String(seat.chat_id), step, text },
      { ...home, returning: "none" }
    );
  }

  return Object.freeze({ keep });
}
