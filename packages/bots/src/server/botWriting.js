import { generateOnce } from "@jskit-ai/agent/server";
import { sendingFixedStart } from "@local/account/meter";
import { botNotes, instructionsFor } from "./botAgent.js";

// A Mercbot bot's one-shot writing jobs, outside its replies: a new bot's welcome and first question, one answer for
// another feature, and a taught skill; and, with no model, its reaction to a person's message.

// A bot's reaction to a person's message for it (D-155, amended 7 Dec 2026), picked from what the message says, in this
// order: thanks, good news, a laugh, praise, a short yes; anything else it looks into.
const REACTIONS = Object.freeze([
  ["❤️", /\b(?:thanks?|thank you|thx|ty|cheers|grazie|merci|gracias|danke|love (?:it|you|this))\b/iu],
  ["🎉", /🎉|🥳|\b(?:congrat\w*|hooray|hurray|yay+|woo+hoo+|we did it|i did it|we got|i got (?:the|my|in)|got the job|passed|promoted|engaged|happy birthday|anniversary)\b/iu],
  ["😂", /😂|🤣|\b(?:(?:ha){2,}h?|lol|lmao|rofl|he(?:he)+)\b/iu],
  ["🙌", /\b(?:awesome|amazing|brilliant|fantastic|excellent|great (?:job|work)|well done|nailed it|let'?s go)\b/iu],
  ["👍", /^\s*(?:ok(?:ay)?|sure|yes|yep|yeah|sounds good|great|good|fine|got it|noted|done|deal|perfect)\b[\s.!]*$/iu]
]);

/**
 * The reaction of the bot a person's message is for: one of 👍 ❤️ 😂 🎉 🙌 👀, from the message's words, or null for a
 * message with no words and nothing attached. No model is asked: the same words always get the same reaction.
 * @param {{ text?: string, attachments?: unknown[] }} body the message's body
 * @returns {string | null}
 */
export function reactionTo(body) {
  const text = String(body?.text || "").replace(/<@[^>]+>/gu, " ").trim();
  if (!text) return body?.attachments?.length ? "👀" : null;
  return REACTIONS.find(([, words]) => words.test(text))?.[0] ?? "👀";
}

async function askJson(model, instructions, prompt) {
  const text = await generateOnce({ model, system: instructions, messages: [{ role: "user", content: prompt }] });
  return JSON.parse(String(text || "").replace(/^```(json)?|```$/gu, "").trim());
}

/**
 * A new bot's own short welcome.
 * @param {import("./types.js").ChatModel} model
 * @param {object} bot
 * @param {string} firstName
 */
export async function writeGreeting(model, bot, firstName) {
  const text = await generateOnce({
    model,
    system: `You are ${bot.name}, a brand-new personal assistant bot in Mercbot.`,
    messages: [
      {
        role: "user",
        content:
          `Write your first message to ${firstName}: greet them by name, say your name, and add one friendly line about being ` +
          `ready to help. One or two short sentences, no emoji, no question.`
      }
    ]
  });
  return String(text || "").trim();
}

/**
 * The first words of a new home's welcome chat in amazing mode (D-322, gettingToKnow.js): a warm, short hello that opens
 * getting to know the person, written fresh each time, never the same twice, asking nothing directly.
 * @param {import("./types.js").ChatModel} model
 * @param {{ name: string }} bot
 * @param {string} firstName
 */
export async function writeAmazingHello(model, bot, firstName) {
  const text = await generateOnce({
    model,
    system: `You are ${bot.name}, a friendly cloud who has just moved into ${firstName}'s brand-new home in Mercbot, to help with anything.`,
    messages: [
      {
        role: "user",
        content:
          `Write your very first message to ${firstName}. Be warm, light and natural, like a friend saying hello, in your own ` +
          "words: never a template, different every time. One to three short sentences. Leave room for them to reply, maybe " +
          "with a light, playful nudge toward what they'd like to call you, but don't ask a direct question or list options. " +
          "No emoji overload: one at most."
      }
    ]
  });
  return String(text || "").trim();
}

/**
 * The question card a new bot opens with: what to help with first, with 3 to 5 options.
 * @param {import("./types.js").ChatModel} model
 * @param {object} bot
 * @param {{ multi: boolean }} options
 */
export async function writeFirstQuestion(model, bot, { multi }) {
  const parsed = await askJson(
    model,
    "You write one short question card for a new assistant bot. Reply with JSON only.",
    [
      `The bot is called ${bot.name}. It helps with work and everyday life: research, monitoring news or prices, shopping and ` +
        `bookings, email and scheduling, documents and more.`,
      "Write a question asking what it should help with first, in under 12 words.",
      "Give 3 or 4 different short options (2 to 5 words each), varied and specific to everyday errands.",
      'JSON shape: {"question": string, "options": [string]}'
    ].join("\n")
  );
  const options = (Array.isArray(parsed.options) ? parsed.options : [])
    .map((option) => String(option).trim().slice(0, 60))
    .filter(Boolean)
    .slice(0, 4);
  if (!parsed.question || options.length < 3) throw new Error("The first question came back incomplete.");
  return {
    question: String(parsed.question).trim().slice(0, 120),
    options,
    multi
  };
}

/**
 * A bot's one answer to `question`, in its own voice and kept nowhere: for a feature that shows it somewhere else. As in
 * its chats (D-274), Mercbot's instructions, the same for every bot of every home, are its system text, under a key of
 * their own; what the bot is (Mercbot's notes: its template, name, additions and knowledge) comes first in the messages.
 * @param {import("./types.js").ChatModel} model
 * @param {object} bot
 * @param {string} question
 */
export async function answerAsBot(model, bot, question) {
  const messages = [...botNotes(bot), question].map((content) => ({ role: "user", content }));
  const text = await sendingFixedStart("answer-as-bot", () => generateOnce({ model, system: instructionsFor(), messages }));
  return String(text || "").trim();
}

const SKILL_WRITER = [
  "You turn a recording of a person doing a task in a web browser into a reusable skill for their assistant.",
  "The recording is a list of what they did: pages opened, clicks, values typed and Enter presses. Values shown as (hidden) were passwords or card details: never guess them; that step means the person signs in.",
  "Reply with JSON only:",
  '{"name": short title of the task, 3 to 6 words;',
  '"description": one sentence on what the skill does;',
  '"input": {"label": what changes each time, in a few words (e.g. "the search term"), "example": the value used in the ' +
    "recording} or null when nothing changes;",
  '"steps": 2 to 8 short steps in plain words, in order, with literal values such as addresses and the example input in `backticks`;',
  '"instructions": the same steps as a numbered Markdown list for the assistant to follow later, with the input written as ' +
    "{{input}} instead of the example, and a first line saying what to ask for if the input wasn't given}.",
  "A step that orders, pays or sends something (placing an order, paying, booking, sending a message or an email, " +
    'submitting a form to someone) starts with "Ask first:" in both steps and instructions, and the instruction says to ' +
    "stop there and go on only once the person has said yes in the chat, every time the skill runs.",
  'Leave out stray clicks that didn\'t matter. If nothing useful happened, reply {"name": ""}.'
].join("\n");

/**
 * A taught task becomes a skill: its name, steps and instructions, its steps that order, pay or send marked "Ask first:"
 * (learning-by-demo.md).
 * @param {import("./types.js").ChatModel} model
 * @param {string[]} lines
 */
export async function writeSkillFromDemo(model, lines) {
  const skill = await askJson(model, SKILL_WRITER, `Recording:\n${lines.join("\n")}`);
  return {
    name: String(skill.name || "")
      .trim()
      .slice(0, 80),
    description: String(skill.description || "")
      .trim()
      .slice(0, 240),
    input: skill.input?.label
      ? { label: String(skill.input.label).slice(0, 80), example: String(skill.input.example || "").slice(0, 120) }
      : null,
    steps: (Array.isArray(skill.steps) ? skill.steps : [])
      .map((step) => String(step).trim())
      .filter(Boolean)
      .slice(0, 12),
    instructions: String(skill.instructions || "").trim()
  };
}

/** The person's language from the page, by its English name; English needs no line. */
export function languageName(tag) {
  const value = String(tag || "").trim();
  if (!/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/u.test(value) || /^en\b/iu.test(value)) return "";
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(value) || "";
  } catch {
    return "";
  }
}
