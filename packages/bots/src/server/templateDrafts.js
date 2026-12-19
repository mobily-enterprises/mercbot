import { MODEL_RETRIES, REASONING, generateOnce } from "@jskit-ai/agent/server";
import { generateText } from "ai";
import { sendingFixedStart } from "@local/account/meter";
import { managesHome } from "@local/account/manages-home";
import { BotsError, botNotFound } from "./botsError.js";
import { changeRefusal, mayChangeBot } from "./botAdditions.js";
import { templateOf } from "./botTemplate.js";
import { isId, signedInId } from "./records/recordRows.js";
import { LIBRARY, LIBRARY_TAGS, TAG, notesFileProblems, oneLine, spreadsheetProblems } from "./templates.js";
import { PLAN_LIMITS } from "./botPlans.js";
import { templateBody, templateProblems } from "../shared/templateBody.js";

// A home's templates made and changed by drafting (D-98, amended 20 November): the bot writes a whole template in one
// billed call, from a sentence ("new"), from a bot ("from-bot"), from the draft on the page and what to change
// ("change"), or for one new bot of Add bots' suggestions ("plan-bot", D-109), on the tag the suggestion gave it. Nothing
// is kept: the draft on the page is the only state, and it is saved as a home template only by Save and use, Save or
// Add, which check it whole again (checkedDraft).

/** The most each thing sent to the drafting call may hold. */
const DRAFT_INPUT_LIMITS = Object.freeze({ describe: 600, request: 2000, summary: 1500, draft: 60000 });

/**
 * The most a drafting answer may hold, in tokens: a whole template at its limits (about 45,000 characters) fits, so an
 * answer is cut off only when it runs far past them.
 */
const DRAFT_OUTPUT_TOKENS = 16000;

/** The library template the system prompt shows as an example of how Mercbot's own are written. */
const EXAMPLE = "blog-article-desk";

/** A template's five parts as one line of JSON, as the drafting call reads and writes them. */
const asJson = (template) => JSON.stringify({
  tag: template.tag,
  description: template.description,
  greeting: template.greeting || "",
  instructions: template.instructions,
  skills: (template.skills || []).map(({ name, description, instructions }) => ({ name, description, instructions }))
});

/** The first line of the drafting call's instructions, which the stand-in model knows it by. */
export const TEMPLATE_WRITER = "You write bot templates for Mercbot.";

/**
 * How every one of Mercbot's own templates says, in so many words, that nothing goes out unasked (D-43): a suggested
 * bot's template must too (D-109), since the person adds it without reading it all first.
 */
const ASKS_FIRST = /\b(?:ask before anything leaves this chat|nothing leaves this chat without (?:the person's|a) yes)\b/iu;

/**
 * The drafting call's system prompt: the same for every call in every home (D-274), so the provider caches it between
 * calls and routes them together under a key of their own. The tags a new template may not take are the home's, so they
 * are in the first user message (withTakenTags).
 */
export function draftSystem() {
  return [
    `${TEMPLATE_WRITER} A template is the job a bot does: every bot that uses it follows it, and each bot may add its own ` +
      "additions after it. Answer with one JSON object and nothing else, with exactly these fields:",
    "- \"tag\": one lowercase word naming the job, 2 to 10 letters or digits, starting with a letter (like meals, capt, " +
      "travel). Not one of the tags already taken, which the first message lists.",
    "- \"description\": one line of at most 120 characters: what a bot with this template does.",
    "- \"greeting\": the bot's first message to a new person, at most 600 characters, containing {firstName}: who it is and " +
      "what it does in a sentence or two, then two or three quoted examples of what to say to it. It asks nothing.",
    "- \"instructions\": at most 8,000 characters, written to the bot (\"You ...\"): what the job is, what to do and what " +
      "not to do, what to report and when, and what to ask before doing. Leave out safety, approvals, accounts and tools: " +
      "Mercbot adds those.",
    "- \"skills\": 1 to 6 skills, each {\"name\" (at most 60 characters), \"description\" (at most 160), \"instructions\" " +
      "(at most 6,000)}. The first is named \"Getting started\": what the bot needs to know and when it asks, since it never " +
      "interviews a new person (which accounts to connect, their preferences, and which routines to offer).",
    "Write it as Mercbot's own templates are: one job; the bot starts with whatever the person asks, straight away, and " +
      "learns as it goes; Getting started begins \"There is no interview.\" and lists what to know, each fact noted with remember as soon as it's learned (the " +
      "bot's notes are read in every turn, routine runs included); a fact it must know before acting (an allergy, a spending limit) asked just before the task that needs " +
      "it, the rest a sensible default it says out loud; one question at a time, only when the task can't go on without it; " +
      "a connected account checked with a numbered line \"1. Check that <App> is connected.\" before the first task that " +
      "needs it; each routine offered once, after a first piece of work the person is happy with, and made only on their " +
      "yes; and instructions that say, in so many words, \"Ask before anything leaves this chat.\"",
    "The records the bot keeps (lists, briefs, trackers, people, dates, anything that should stay up to date) go in the " +
      "home's tables, never in a spreadsheet, a sheet or a document: the bot finds the table with data_tables and adds a " +
      "shared one the home lacks with table_ensure. The bot's notes hold only what it learns about the person, their preferences and the job's setup. Name " +
      "a spreadsheet only for when the person asks for one (an export).",
    "Keep it general enough for every bot that will use it: nothing about one person, place or account unless the " +
      "request asks for it. Write plainly, as Mercbot's own templates are written. Here is one of them:",
    asJson(LIBRARY.get(EXAMPLE))
  ].join("\n");
}

/**
 * A drafting call's first user message: what to write, then the tags a new template may not take, the library's and the
 * home's.
 * @param {string} user
 * @param {Iterable<string>} taken
 */
export const withTakenTags = (user, taken) =>
  `${user}\n\nTags already taken, which the new template's tag may not be: ${[...taken].sort().join(", ")}.`;

/** The user message for a new template, from what bots with it will do. @param {string} describe */
export const newDraftPrompt = (describe) => `Write a template for bots that will: ${describe}`;

/**
 * The user message for a template made from a bot: its template now, how its person has used it (the newest summary of
 * their own chat, never anyone else's), its routines' names and schedules, and, folded in, its additions.
 * @param {{
 *   name: string,
 *   template: object | null,
 *   summary: string,
 *   routines: Array<{ name: string, schedule: string }>,
 *   additions?: string
 * }} bot
 */
export function fromBotPrompt({ name, template, summary, routines, additions = "" }) {
  return [
    `Write a template from this bot, ${name}, for every bot that does the same job.`,
    `Its template now: ${template ? asJson(template) : "none yet"}`,
    `How it has been used: ${summary || "nothing yet: its chat has no summary."}`,
    `Its routines: ${routines.map((routine) => `${routine.name} (${routine.schedule})`).join("; ") || "none"}`,
    ...(additions ? [`Its additions, to fold into the template: ${additions}`] : [])
  ].join("\n");
}

/**
 * The user message for one new bot of Add bots' suggestions (D-109): its name, tag and job, what the person asked for,
 * and what the other bots suggested with it do, so it doesn't do their jobs.
 * @param {{ describe: string, bot: { name: string, tag: string, description: string }, team: Array<{ name: string, description: string }> }} input
 */
function planBotPrompt({ describe, bot, team }) {
  return [
    `Write a template for a bot named ${bot.name}, tag ${bot.tag}, whose job is: ${bot.description}`,
    `It is one of the bots suggested for what the person asked: ${describe}`,
    team.length
      ? `The others suggested with it do these jobs, so leave them out: ${team.map((other) => `${other.name}: ${other.description}`).join("; ")}`
      : "No other bot is suggested with it.",
    `Use the tag ${bot.tag}.`
  ].join("\n");
}

/** The user message for a change: the whole draft on the page and what to change in it. */
export const changeDraftPrompt = (draft, request) =>
  `Here is a template: ${asJson(draft)}\nChange it as asked, keeping everything else exactly as it is, and answer with the whole template:\n${request}`;

/** What the second call is told when the first answer couldn't be used. @param {Array<{ field: string, text: string }>} problems */
const retryPrompt = (problems) =>
  `That template can't be used: ${problems.map(({ field, text }) => `${field}: ${text}`).join(" ")} ` +
  "Answer again with the whole template as one JSON object, with these put right.";

/**
 * The model's answer as a draft, and what's wrong with it: an answer that isn't one JSON object is all wrong. With
 * `tag`, the draft takes it whatever the answer says; with `asksFirst`, instructions that don't say ASKS_FIRST's words
 * are wrong too.
 * @param {unknown} text
 * @param {Set<string>} taken
 * @param {{ tag?: string | null, asksFirst?: boolean }} [rules]
 */
export function readDraft(text, taken, { tag = null, asksFirst = false } = {}) {
  const words = String(text || "");
  const json = words.slice(words.indexOf("{"), words.lastIndexOf("}") + 1);
  let parsed = null;
  try {
    parsed = JSON.parse(json);
  } catch {
    // Not JSON: no draft.
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { draft: null, problems: [{ field: "answer", text: "It isn't one JSON object." }] };
  }
  const draft = { ...templateBody(parsed), ...(tag ? { tag } : {}) };
  const problems = templateProblems(draft, { taken });
  // Its records go in the home's tables (D-130), as a library template's must: a draft naming a spreadsheet is written again.
  for (const text of spreadsheetProblems(draft)) problems.push({ field: "instructions", text });
  // What its bot learns goes in its notes (D-305), never a file: a draft that keeps notes in one is written again.
  problems.push(...notesFileProblems(draft));
  if (asksFirst && !ASKS_FIRST.test(draft.instructions)) {
    problems.push({ field: "instructions", text: "Say, in so many words: \"Ask before anything leaves this chat.\"" });
  }
  return { draft, problems };
}

/**
 * The tags a home's new or changed template may not take: Mercbot's library's and the home's own, but `except` (the
 * tag of the template being changed).
 * @param {{ tagsOf: (options: object) => Promise<Set<string>> }} homeTemplates records.homeTemplates
 * @param {object} options
 * @param {string | null} [except]
 */
export async function takenTags(homeTemplates, options, except = null) {
  const home = await homeTemplates.tagsOf(options);
  if (except) home.delete(except);
  return new Set([...LIBRARY_TAGS, ...home]);
}

/**
 * A draft a person sends to be kept, checked whole: its five parts and nothing else, whatever else it carries, so a
 * template body from a client is only ever a home template. Refused (422) with its problems at their parts.
 * @param {unknown} value
 * @param {Set<string>} taken
 */
export function checkedDraft(value, taken) {
  const draft = templateBody(value);
  // A home's template, as a library one, never tells its bot to keep notes in a file (D-305).
  const problems = [...templateProblems(draft, { taken }), ...notesFileProblems(draft)];
  if (problems.length) {
    throw new BotsError(422, `The template isn't ready to save: ${problems.map(({ field, text }) => `${field}: ${text}`).join(" ")}`, {
      code: "bots_template_draft_invalid",
      params: { problems }
    });
  }
  return draft;
}

/** The refusal for anyone but the home's owners and admins (managesHome), who edit and delete its templates. */
export const manageRefusal = () =>
  new BotsError(403, "Only the home's owners and admins can change or delete its templates.", { code: "bots_template_manage_forbidden" });

/** What a person typed for the drafting call: refused (400) when empty, saying `missing`, or longer than `max`. */
function typed(value, max, field, missing) {
  const words = String(value ?? "").trim();
  if (!words) throw new BotsError(400, missing, { code: `bots_template_draft_${field}_missing` });
  if (words.length > max) {
    throw new BotsError(400, `That's longer than ${max.toLocaleString("en")} characters. Say it more briefly.`, { code: `bots_template_draft_${field}_too_long` });
  }
  return words;
}

/**
 * Drafting a template (POST …/bots/templates/draft): one call to the chat model, metered and charged like a reply to
 * the home and the person, and to the bot for one made from a bot. An answer that isn't a whole, valid template is asked
 * for once more with its problems (a second billed call); a second such answer is refused.
 * @param {object} dependencies
 * @param {import("./types.js").BotRecords} dependencies.records mercbot.bots.records
 * @param {import("@local/account/server/types").Meter} dependencies.meter
 * @param {(chatId: string) => Promise<string>} dependencies.summaryOf a chat's newest summary, "" for none
 * @param {(system: string, messages: Array<{ role: string, content: string }>) => Promise<string | { text: string, finishReason: string }>} dependencies.write
 *   the model's answer to one call (writeWith), or its words alone
 */
export function createTemplateDrafts({ records, meter, summaryOf, write }) {
  /** The user message and tags for a template made from a sentence. */
  async function fromWords(input, options) {
    const describe = typed(input.describe, DRAFT_INPUT_LIMITS.describe, "describe", "Say in a sentence what bots with this template will do.");
    return { user: newDraftPrompt(describe), taken: await takenTags(records.homeTemplates, options), botId: null };
  }

  /**
   * The user message for a template made from a bot the person may change: its template, its additions only when
   * they're folded in, and, from the person's own direct chat with it (never a chat with others, whose words would go
   * into a template the whole home sees), that chat's newest summary and the bot's routines there.
   */
  async function fromBot(input, options) {
    const botId = String(input.botId ?? "");
    if (!isId(botId)) throw botNotFound();
    const row = await records.bots.get(botId, options);
    if (!mayChangeBot(row.made_by, signedInId(options), options)) {
      throw new BotsError(403, changeRefusal(row.name), { code: "bots_template_forbidden" });
    }
    const template = await templateOf(row, records.homeTemplates, options);
    const direct = await records.chats.directWith(botId, options);
    const seat = direct ? await records.chats.chatBotOf(botId, String(direct.id), options) : null;
    const routines = seat ? await records.work.routinesOf(String(seat.id), options) : [];
    const user = fromBotPrompt({
      name: row.name,
      template,
      summary: String((direct && await summaryOf(String(direct.id))) || "").slice(0, DRAFT_INPUT_LIMITS.summary),
      routines: routines.map((routine) => ({ name: routine.name, schedule: routine.schedule })),
      additions: input.foldAdditions === true ? row.additions || "" : ""
    });
    return { user, taken: await takenTags(records.homeTemplates, options), botId: String(row.id) };
  }

  /** The user message for a change to the draft on the page; for one of the home's templates, its own tag is free. */
  async function fromDraft(input, options) {
    let own = null;
    if (input.templateId !== undefined && input.templateId !== null) {
      if (!managesHome(options?.context)) throw manageRefusal();
      own = /^\d+$/u.test(String(input.templateId)) ? await records.homeTemplates.find(String(input.templateId), options) : null;
      if (!own) throw new BotsError(404, "There's no bot template at that link.", { code: "bots_template_not_found" });
    }
    const draft = templateBody(input.draft);
    if (JSON.stringify(draft).length > DRAFT_INPUT_LIMITS.draft) {
      throw new BotsError(400, "That draft is too long to change. Shorten it first.", { code: "bots_template_draft_too_long" });
    }
    const request = typed(input.request, DRAFT_INPUT_LIMITS.request, "request", "Say what to change.");
    return { user: changeDraftPrompt(draft, request), taken: await takenTags(records.homeTemplates, options, own?.tag), botId: null };
  }

  /**
   * The user message for one new bot of Add bots' suggestions (D-109): what the person asked, the bot's name, a tag no
   * other template has (400 otherwise: the suggestion gave it a free one) and its job, and the other bots suggested with
   * it. Its draft keeps the tag and must say that nothing goes out unasked.
   */
  async function fromPlan(input, options) {
    const describe = typed(input.describe, DRAFT_INPUT_LIMITS.describe, "describe", "Say what the bots are for.");
    const bot = {
      name: oneLine(input.bot?.name, PLAN_LIMITS.name),
      tag: String(input.bot?.tag ?? ""),
      description: oneLine(input.bot?.description, PLAN_LIMITS.description)
    };
    if (!bot.name || !bot.description || !TAG.test(bot.tag)) {
      throw new BotsError(400, "Say the bot's name, tag and job.", { code: "bots_template_draft_bot" });
    }
    const team = Array.isArray(input.team) ? input.team : [];
    if (team.length >= PLAN_LIMITS.bots) {
      throw new BotsError(400, `A suggestion has at most ${PLAN_LIMITS.bots} bots.`, { code: "bots_template_draft_team" });
    }
    const taken = await takenTags(records.homeTemplates, options);
    // The suggestion gave it a free tag: one taken since is said so, with what the person can do on its card.
    if (taken.has(bot.tag)) {
      throw new BotsError(400, `Another template has the tag ${bot.tag} now. Remove this bot, or ask for the suggestions again.`, {
        code: "bots_template_draft_tag_taken",
        params: { tag: bot.tag }
      });
    }
    const others = team
      .map((other) => ({ name: oneLine(other?.name, PLAN_LIMITS.name), description: oneLine(other?.description, PLAN_LIMITS.description) }))
      .filter((other) => other.name);
    return { user: planBotPrompt({ describe, bot, team: others }), taken, botId: null, rules: { tag: bot.tag, asksFirst: true } };
  }

  const PURPOSES = Object.freeze({ new: fromWords, "from-bot": fromBot, change: fromDraft, "plan-bot": fromPlan });

  /**
   * The model's draft, asked again once with its problems. A second answer that can't be used is refused with its
   * problems: one cut off at DRAFT_OUTPUT_TOKENS says so (`bots_template_draft_cut`, logged), as different words
   * wouldn't help it.
   */
  async function written(system, user, taken, rules) {
    const asked = [{ role: "user", content: withTakenTags(user, taken) }];
    const first = answerOf(await write(system, asked));
    const read = readDraft(first.text, taken, rules);
    if (!read.problems.length) return read;
    const again = [...asked, { role: "assistant", content: first.text }, { role: "user", content: retryPrompt(read.problems) }];
    const last = answerOf(await write(system, again));
    const second = readDraft(last.text, taken, rules);
    if (!second.problems.length) return second;
    const params = { problems: second.problems };
    if (last.finishReason === "length") {
      console.warn(`A template draft was cut off at ${DRAFT_OUTPUT_TOKENS} tokens: ${second.problems.map(({ field, text }) => `${field}: ${text}`).join(" ")}`);
      throw new BotsError(422, "Its template was too long to finish.", { code: "bots_template_draft_cut", params });
    }
    throw new BotsError(422, "Couldn't write a template from that. Try different words.", { code: "bots_template_draft_failed", params });
  }

  /**
   * A whole draft, { draft, problems }, for
   * `{ purpose, botId?, describe?, draft?, request?, foldAdditions?, templateId?, bot?, team? }`. Nothing is kept.
   * @param {Record<string, unknown>} input
   * @param {object} options the call's options
   */
  async function draftTemplate(input = {}, options) {
    const purpose = PURPOSES[String(input.purpose || "")];
    if (!purpose) throw new BotsError(400, "Say whether this is a new template, one from a bot or a change.", { code: "bots_template_draft_purpose" });
    const { user, taken, botId, rules = {} } = await purpose(input, options);
    // Someone is waiting on it, so it's the chat kind of work, as a reply is (D-59); its system text is every home's.
    const { draft, problems } = await meter.track({ ...(botId ? { botId } : {}), work: "chat" }, () =>
      sendingFixedStart("template-draft", () => written(draftSystem(), user, taken, rules)));
    return { draft, problems };
  }

  return Object.freeze({ draftTemplate });
}

/**
 * One drafting call's answer: its words and how it ended (the AI SDK's finishReason, "length" when cut off). A writer
 * that can't tell how its call ended answers its words alone.
 * @param {string | { text?: string, finishReason?: string }} answer
 */
const answerOf = (answer) =>
  (answer !== null && typeof answer === "object" ? { text: String(answer.text || ""), finishReason: String(answer.finishReason || "") } : { text: String(answer || ""), finishReason: "" });

/** The model's answer to one drafting call, through the chat model, with how it ended, at most DRAFT_OUTPUT_TOKENS long. */
export const writeWith = (model) => async (system, messages) => {
  const result = await generateText({
    model, system, messages, providerOptions: REASONING.off, maxRetries: MODEL_RETRIES, maxOutputTokens: DRAFT_OUTPUT_TOKENS
  });
  return { text: String(result.text || ""), finishReason: String(result.finishReason || "") };
};

/** The model's words alone for one call, through the chat model, as Add bots' plans read them (botPlans.js). */
export const wordsWith = (model) => async (system, messages) => String(await generateOnce({ model, system, messages }) || "");
