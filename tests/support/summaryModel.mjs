import { MockLanguageModelV4 } from "ai/test";
import { createChatModel } from "../../packages/bots/src/server/model.js";
import { testServerEnv } from "./testEnv.mjs";

// The chat model for the turn tests that summarise a chat (botHistory.js): Mercbot's own summary call (JSKIT's
// writeSummary, with Mercbot's HISTORY_LIMITS and name) reaches it as a model request, and it answers what `answer`
// returns for what that request holds, the summary so far and the messages to fold in, read back out of it. Every other
// call goes to the test model, which has no AI set up (botDoubles.mjs), as without it.

/** The text of a request's message: a string, or its text parts joined. */
const textOf = (content) => (typeof content === "string" ? content : content.map((part) => part.text || "").join(""));
// How writeSummary marks the summary so far and the messages to fold in, in its one user message.
const PREVIOUS = /<<summary>>\n([\s\S]*?)\n<<end summary>>/u;
const MESSAGES = /<<messages>>\n([\s\S]*)\n<<end messages>>/u;

/**
 * A chat model answering a chat's summary call with `answer({ previous, text })` ("" for no summary so far), and keeping
 * each summary request as `sent`: `{ system, content, maxOutputTokens }`.
 * @param {(input: { previous: string, text: string }) => Promise<string> | string} answer
 */
export function summaryModel(answer) {
  const sent = [];
  const fallback = createChatModel(testServerEnv());
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      const user = options.prompt.find((message) => message.role === "user");
      const content = user ? textOf(user.content) : "";
      const messages = MESSAGES.exec(content);
      if (!messages) return fallback.doGenerate(options);
      const system = options.prompt.find((message) => message.role === "system")?.content ?? "";
      sent.push({ system, content, maxOutputTokens: options.maxOutputTokens });
      const text = await answer({ previous: PREVIOUS.exec(content)?.[1] ?? "", text: messages[1] });
      return {
        content: [{ type: "text", text }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
        warnings: []
      };
    }
  });
  return Object.assign(model, { sent });
}
