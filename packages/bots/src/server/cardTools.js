import { createTool } from "@jskit-ai/agent/server";
import { z } from "zod";

/**
 * A connect card that can still be signed in from: "waiting" until the person starts
 * the sign-in from it, then "connecting" until the app is connected ("connected") and the bot carries on.
 */
export const CONNECT_WAITS = Object.freeze(["waiting", "connecting"]);

// Each tool's input, made once as the module loads: every turn offers the same schema, which the agent converts once.
const SUGGEST_CONNECT_INPUT = z.object({
  app: z.string().min(2).max(80).describe("The app's name, e.g. Google Calendar"),
  task: z.string().min(3).max(200).describe("The task you'll finish once it's connected, in a few words")
});
const ASK_WITH_OPTIONS_INPUT = z.object({
  question: z.string().min(3).max(160),
  options: z.array(z.string().min(1).max(60)).min(2).max(5),
  multi: z.boolean().optional().describe("True if they may pick several")
});
const SUGGEST_REPLIES_INPUT = z.object({
  suggestions: z.array(z.string().min(1).max(60)).min(1).max(3)
    .describe("One to three short replies in the person's own words, e.g. Make an app")
});

// A question that calls itself a placeholder, or tells the person to ignore it ("Placeholder — ignore.", "Ignore this"):
// no question at all, but a bot trying the tool out, whose card the person would still get. Only the question naming
// itself so: "Placeholder", "Dummy question?", "Test: …", lorem ipsum, or a closing "(please) ignore (this)" of its own
// (at its start or after a stop, a comma or a dash, never asked: "Ignore it?" is a question). A real question about
// ignoring something ("Which senders should I ignore?") or about placeholders or dummy data is asked.
const PLACEHOLDER =
  /\blorem ipsum\b|^\W*(?:placeholder|dummy|test)(?:\s+(?:question|card|options?|prompt))?(?:[^\w\s]*$|\s*[—–:-])|(?:^\W*|[.,;:!—–-]\s*)(?:please\s+)?ignore(?:\s+(?:this|it|me)(?:\s+(?:question|card|one))?)?[^\w?]*$/iu;
const NOT_A_QUESTION = "That isn't a real question: ask_with_options shows the person a card to answer, so never use it to try something out. " +
  "Ask a real question with real answers, or none.";

/**
 * A card to connect `plugin` (its catalogue entry) for `task`, the few words of what the bot does once it's connected:
 * the bot's suggest_connect card, and the welcome chat's Gmail card.
 * @param {{ id: string, name: string, logo?: string, logoImage?: string, color?: string, icon?: string, soon?: boolean, oauth?: object, mcp?: object, credentials?: object }} plugin
 * @param {string} task
 */
export function connectCard(plugin, task) {
  // An app Mercbot can't sign in to yet still gets its card: its button asks for it,
  // and the bot offers the website meanwhile.
  const ready = !plugin.soon && Boolean(plugin.oauth || plugin.mcp || plugin.credentials);
  return {
    kind: "connect",
    role: "bot",
    body: {
      app: plugin.name,
      plugin: { id: plugin.id, logo: plugin.logo, logoImage: plugin.logoImage, color: plugin.color, icon: plugin.icon },
      subtitle: `Let your bot use ${plugin.name} for you`,
      footnote: ready
        // What approvals.js decides (a change that can be undone, or one a rule allows, goes ahead), never more.
        ? "Your bot asks before anything it can't undo, as Settings → Permissions says. You can remove the account in Connect accounts at any time."
        : `Mercbot's connection to ${plugin.name} is on its way. Ask for it here and you'll be among the first to have it.`,
      button: ready ? "Connect" : "Ask for it",
      // A card that can connect waits for it: once the person signs in from it, the bot finishes
      // the task by itself (connectFollowUps.js).
      ...(ready ? { status: "waiting" } : { soon: true }),
      task: task.trim()
    }
  };
}

/**
 * The reply's suggested replies, as its text message's body has them (`{ suggestions }`, or nothing): taken out of the
 * reply's cards `after`, where suggest_replies keeps them until the reply is posted, so they never post on their own.
 * They ride in `after` meanwhile so that what keeps Vault values out of the reply's cards (D-263) reads them too.
 * @param {object[]} after
 */
export function takeSuggestions(after) {
  const index = after.findIndex((message) => message.kind === "suggestions");
  if (index < 0) return {};
  const [message] = after.splice(index, 1);
  return { suggestions: message.body.suggestions };
}

/**
 * Cards under the reply: one to connect an app a task needs, and a question with a few answers to tap. Each is for the
 * person the turn works for (botReplies sets `body.for`).
 * @param {object} shared
 * @param {import("@local/integrations/server/types").Integrations} shared.integrations
 * @param {object[]} shared.after
 * @param {import("./types.js").CallOptions} shared.call the turn's call options
 */
export function buildCardTools({ integrations, after, call }) {
  const tools = {};
  // A task that needs an app that isn't connected: an inline card to connect it,
  // then the bot finishes the task once it's signed in, instead of refusing or using the website.
  // What the card asks the bot to say, given again if it's asked for a second time.
  let shown = null;
  async function suggestConnect({ app: wanted, task }) {
    if (shown) return { ...shown, status: "already shown" };
    const plugin = integrations.appNamed(wanted);
    if (!plugin) return { error: `${wanted} isn't one of the apps Mercbot connects to; use its website in your browser if it has one.` };
    if (await integrations.hasConnected(plugin.id, call)) {
      return { error: `${plugin.name} is already connected; ${plugin.mcp ? "use it with use_connected_app" : "use its tools"}.` };
    }
    const card = connectCard(plugin, task);
    after.push(card);
    const ready = card.body.status === "waiting";
    shown = ready
      ? {
          status: "card shown",
          note:
            // Stop and wait: the app's website shows only its sign-in meanwhile, and a turn still working holds the chat, so
            // the follow-up the sign-in starts (connectFollowUps.js) would wait for it.
            `The connect card is below your message. In one line, say that once ${plugin.name} is connected you'll ${task.trim()} ` +
            "straight away, then stop: don't open its website meanwhile, even to look. Once they sign in from the card, you're " +
            "woken here to do it."
        }
      : {
          status: "card shown, not connectable yet",
          note:
            `A card for ${plugin.name} is below your message. In one line say that Mercbot's connection to ${plugin.name} is on its ` +
            `way (the card's own words), and offer to ${task.trim()} on its website in your browser meanwhile.`
        };
    return shown;
  }
  tools.suggestConnect = createTool(
    Object.freeze({
      id: "suggest_connect",
      description:
        "When a request needs an app that isn't connected (e.g. add something to their Todoist), show a card to connect it. Use it instead of refusing, and before falling back to the app's website.",
      inputSchema: SUGGEST_CONNECT_INPUT,
      execute: (input, options) => suggestConnect(input, options)
    })
  );

  /**
   * A question with a few answers to tap, on the same card
   * the first conversation uses; their pick comes back as their reply.
   */
  async function askWithOptions({ question, options, multi }) {
    if (PLACEHOLDER.test(question)) return { error: NOT_A_QUESTION };
    if (after.some((message) => message.kind === "choice")) return { status: "already asked" };
    after.push({
      kind: "choice",
      role: "bot",
      body: {
        purpose: "question",
        question: question.trim(),
        options: options.map((option) => option.trim()),
        multi: Boolean(multi),
        chosen: null
      }
    });
    return { status: "waiting_for_answer", note: "The question card is below your message; keep your message to a line and stop." };
  }
  tools.askWithOptions = createTool(
    Object.freeze({
      id: "ask_with_options",
      description:
        "Ask the person one question with two to five short answers to tap, such as which app a deck is for or which style they prefer. Then stop and wait for their pick.",
      inputSchema: ASK_WITH_OPTIONS_INPUT,
      execute: (input, options) => askWithOptions(input, options)
    })
  );

  return tools;
}

/**
 * suggest_replies: up to three replies the person might send next, shown as chips under the reply (the newest one only)
 * and sent as their message when tapped: a next step to take, as after the first top-up. Asked again, the latest replace
 * them. Kept with the reply's cards until it's posted (takeSuggestions). Offered in the person's own turn, a chat inside
 * an app's among them (the same tools as their own turn's, D-274); work another bot asked for offers it and refuses it
 * (PERSONS_OWN_TOOLS), and a routine's run and an app's task don't offer it (botTools.js): no one there taps them.
 * @param {{ after: object[] }} shared the reply's cards
 */
export function buildSuggestReplies({ after }) {
  async function suggestReplies({ suggestions }) {
    const seen = new Set();
    const kept = suggestions.map((suggestion) => suggestion.trim()).filter((suggestion) => {
      const key = suggestion.toLowerCase();
      if (!suggestion || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (!kept.length) return { error: "Give one to three short replies the person might send next." };
    takeSuggestions(after);
    after.push({ kind: "suggestions", role: "bot", body: { suggestions: kept } });
    return { status: "shown", note: "They show as buttons under your message; don't list them in it too." };
  }
  return {
    suggestReplies: createTool(Object.freeze({
      id: "suggest_replies",
      description:
        "Offer one to three short replies the person can tap to send, under your message, when there's an obvious next step (e.g. Make an app, Connect my email). Not for a question that needs an answer: use ask_with_options.",
      inputSchema: SUGGEST_REPLIES_INPUT,
      execute: (input) => suggestReplies(input)
    }))
  };
}
