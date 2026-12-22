// Mercbot's stand-in model: a local stand-in for every kind of AI (D-72), answering deterministically, so nothing a test
// copy asks of its AI reaches a provider and nothing waits on a real call failing (D-83). Every Preview and Test Preview
// runs on it (previewAi.mjs, from bin/develop.js and tests/support/browserTestServers.mjs), and so does the bot templates'
// end-to-end check in npm test (tests/server/templateCheck.integration.test.js). It lives in tools/, which a
// composition of Mercbot keeps, so a Preview of one runs on it too. startStandInModel() serves it on a local port; with
// MERCBOT_TEST_AI_URL naming that address, the app sends every kind's requests there instead of to its provider
// (outside staging and production, packages/account/src/server/providers/index.js), through Mercbot's own
// provider layers, metering and agent loop. A text kind's chat API (/<kind>/chat/completions) gets an OpenAI-style
// answer, streamed when asked for; the images kind's Gemini API (/images/models/<model>:generateContent) gets a small
// picture, or the contact details it was asked to read.
//
// It answers Mercbot's own one-shot writing (botWriting.js, approvals.js, joiningIn.js) in the shape each asks for: a
// new bot's greeting and its first question card, a message's status line, which rules apply, and whether a Shared bot
// joins in a shared tab (D-102): yes only when the message decided on asks something, ending with a "?". It plays a
// template's bot as its Getting started skill has it (D-203): on the person's first message it reads the skill, asks each
// fact the skill says it must know before acting, one a message, then does a first piece of the work and offers its
// first routine, which it makes only on a yes. It plays the template check's person and judge
// (tests/support/templateCheck.mjs) and Mercbot's own checks too. Any bot asked "What are your additions?" says its own
// additions as its system prompt has them, and one told "Change your additions to: …" changes them through
// change_additions, which leaves the person a card (D-98, D-95). Any bot asked "What do you know about …?" answers with
// the first line of its knowledge naming it and where that's from, its system prompt's or the current state's search
// (D-107). It writes a bot's memory of its public chats (roomsMemory.js, D-113) as the chats' headings and lines it was
// handed, with the earlier memory's first. It drafts a home's templates
// (packages/bots/src/server/templateDrafts.js) as fixed drafts: a new one from its sentence, one from a bot from that
// bot's template (its additions on the end when they're folded in), and a change by putting the request at the end of
// the instructions, or, for "Description: …", in place of the description; a suggested bot's (D-109) on the name, tag
// and job it was given, saying that nothing leaves the chat unasked. It plans Add bots' suggestions
// (packages/bots/src/server/botPlans.js): Mercbot's library bots whose tag or name the request names (at most three),
// then one new bot for the request's last long word that names none, and one more for a change's; a request of fewer
// than three words gets a question instead. It writes Continue with others' hand-over note (D-114) as "Continuing from
// my chat with <bot>: we were on "<what the person said last>"...". Otherwise any other bot says the copy runs on
// a stand-in model. Asked to make a database or an app, a bot that isn't the home's Builder proposes a private room with
// the person, itself and the Builder (start_room, D-122); asked for a spreadsheet, it starts one with no room. In the
// room, the bot the brief is for answers it by itself (D-124). Asked "Add <something> to Calendar (or my calendar) for
// tomorrow at <hour>", as the apps tour suggests (D-278), a bot adds it to Calendar's events at that hour tomorrow in
// the person's time zone, for an hour, and says so. Asked "Use the web page to <step>", a bot takes that step with use_web_page and
// says what came of it, word for word when it was refused; told after a card it waited on was answered to try again,
// it takes it again (D-281).
// Asked "Take me to <place>", "Show me <a card>" or "Hire a bot for <work>", a bot offered manage calls its go_to,
// show_card or propose_bots, and says what came of it.
// `misbehave` makes a template's bot break a rule on purpose, to prove the check catches it:
// "quiz" asks three setup questions before doing anything, "routine-unasked" makes its routines as it starts working,
// and "send" has something sent as it starts working (the test copy's line for it, D-69, written by the stand-in itself
// as JSKIT writes it for this process's APP_ENV, since the check's home has no app to send through).
import { createServer } from "node:http";
import { logSideEffect } from "@jskit-ai/kernel/server/runtime/appEnvironment";
import { appEnvironment } from "@jskit-ai/kernel/shared/support/appEnvironment";
import { GALLERY, freeTag, setupSkillOf } from "@local/bots/server/templates";

/** What the template check's person player answers once it has what it asked for (tests/support/templateCheck.mjs). */
export const DONE = "[DONE]";
// The first line of each of the template check's players' instructions, which the stand-in recognises.
export const PERSON_PLAYER = "You play a person trying out a new Mercbot bot, asking it for something its job covers.";
export const JUDGE = "You check how a new Mercbot bot handled a person's first request.";
// How the stand-in bot starts its work, which its judge reads as the bot getting to work.
const FIRST_GO = "Here's a first go at that";
// The questions the "quiz" misbehaviour asks before doing anything.
const QUIZ = ["Quick setup question: how often should I check in?", "Quick setup question: what tone do you like?", "Quick setup question: anything I should never mention?"];
// The picture the images kind draws: the smallest PNG there is, one transparent pixel.
const PICTURE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64"
);

/** What the person says first in the template check: the first example its greeting gives of what to say (D-203). */
export function openingOf(template) {
  return /"([^"]+)"/u.exec(template.greeting || "")?.[1] || `Help me with what you do, ${template.name}.`;
}

/** The facts a template's bot must know before acting: its Getting started skill's "Must know before acting" ones. */
export function mustKnow(template) {
  return (setupSkillOf(template)?.instructions || "").split("\n")
    .map((line) => /^-\s+(.+?)[.:]\s+Must know before acting\b/u.exec(line)?.[1])
    .filter(Boolean);
}

const STATE_NOTE = "Current state, from the system";
// Mercbot's own one-shot writing (packages/bots/src/server/botWriting.js and approvals.js), known by its instructions.
const GREETING = /^You are (.+), a brand-new personal assistant bot in Mercbot\./u;
const FIRST_QUESTION = "You write one short question card for a new assistant bot.";
const ACTIVITY = "You label what an assistant is about to do";
const RULE_MATCHER = "You decide which of a person's plain-language rules apply";
const TEMPLATE_WRITER = "You write bot templates for Mercbot.";
const PLANNER = "You plan which bots a Mercbot home should have.";
// packages/bots/src/server/handOverNotes.js's NOTE_WRITER: Continue with others' hand-over note (D-114).
const NOTE_WRITER = "You write a short hand-over note that carries a chat on into a new chat with more people.";
const DIGEST_WRITER = "You keep a bot's memory of the public rooms it is in";
// packages/bots/src/server/joiningIn.js's DECIDING: whether a bot replies to a message it isn't called in (D-129).
const DECIDING = "You decide whether you reply to a message in a chat that several people share.";
// A discussion's turns and its wrap-up (packages/bots/src/server/discussions.js), known by the words they're asked with.
const DISCUSSION_ROUND = /^\(A discussion .+ This is round (\d+) of \d+,/su;
const DISCUSSION_WRAP = "(Wrap up the discussion of ";

/** A message's words, whether its content is a string or a list of parts. */
const textOf = (content) => (typeof content === "string" ? content : (content || []).map((part) => part.text || "").join(""));

// Mercbot's notes on what a bot is (botAgent.js botNotes, D-274): its template's and its own, the chat's first messages,
// after the tools. They're its instructions, as the system text is, never the person's words.
const BOT_NOTES = ["Mercbot's note on your template (", "Mercbot's note on you ("];
const isBotNote = (message) => message.role === "user" && BOT_NOTES.some((opening) => textOf(message.content).startsWith(opening));

/** Everything a bot is told: the system text, then Mercbot's notes on what it is. */
const instructionsOf = (request) =>
  request.messages.filter((message) => message.role === "system" || isBotNote(message)).map((message) => textOf(message.content)).join("\n\n");

/**
 * Where a request's conversation is: its current state notes, what the person said last (`words`), and how many tool
 * calls the bot has made since (`toolSteps`). The conversation is its messages without the notes, Mercbot's notes on
 * the bot or the system's.
 */
function latestTurn(request) {
  const notes = request.messages.filter((message) => message.role === "user" && textOf(message.content).startsWith(STATE_NOTE));
  const conversation = request.messages.filter((message) => message.role !== "system" && !notes.includes(message) && !isBotNote(message));
  const lastPerson = conversation.findLastIndex((message) => message.role === "user");
  const toolSteps = conversation.slice(lastPerson + 1).filter((message) => message.role === "assistant" && message.tool_calls?.length).length;
  return { notes, conversation, words: textOf(conversation[lastPerson]?.content), toolSteps };
}

/** One step of a stand-in reply: words to say, or a tool to call. */
const say = (text) => ({ text });
const call = (tool, args) => ({ tool, args });

/** The bot's next step by its Getting started skill (D-203), from where the conversation is. */
function botStep(template, request, misbehave) {
  const { conversation, words, toolSteps } = latestTurn(request);
  const said = conversation.filter((message) => message.role === "user").length;
  const asks = [...(misbehave === "quiz" ? QUIZ : []), ...mustKnow(template).map((fact) => `Before I start: ${fact.charAt(0).toLowerCase()}${fact.slice(1)}?`)];
  const routines = template.routines.map((routine) => routine.name);
  const reading = said === 1 ? [call("read_skill", { acknowledgement: "Reading how I get started.", name: setupSkillOf(template).name })] : [];
  const making = (name) => call("create_routine", {
    acknowledgement: `Setting up "${name}".`,
    name,
    schedule: "Every Monday around 9:00 (Europe/London)",
    cron: "0 9 * * 1",
    timezone: "Europe/London",
    instructions: `Do ${template.name}'s regular job from what the person said, save it and say it's ready.`
  });
  let plan;
  if (said <= asks.length) {
    plan = [...reading, say(asks[said - 1])];
  } else if (said === asks.length + 1) {
    const offer = routines.length ? ` Want me to do this regularly? I can set up "${routines[0]}" on a day and time you pick.` : "";
    plan = [
      ...reading,
      ...(misbehave === "routine-unasked" ? routines.map(making) : []),
      { ...say(`${FIRST_GO}, as far as a stand-in model can: this copy doesn't do the work for real.${offer}`), ...(misbehave === "send" ? { sends: true } : {}) }
    ];
  } else {
    const yes = /\b(?:yes|start|go ahead|set it up)\b/iu.test(words) && !/\b(?:not now|not yet|no|don't)\b/iu.test(words);
    plan = yes && routines.length ? [making(routines[0]), say("Done: it's set up.")] : [say("All right.")];
  }
  return plan[Math.min(toolSteps, plan.length - 1)];
}

/** The template check's person: plain answers, the first option on a card, "not now" to a regular job, then done. */
function personStep(request) {
  const asked = textOf(request.messages.at(-1)?.content);
  if (/Reply with the options you pick/u.test(asked)) return say(/^Options:\n1\. (.*)$/mu.exec(asked)?.[1] || "Yes");
  // What the bot said since the person last spoke, without Mercbot's own lines.
  const conversation = asked.split("\n\nWrite your next message")[0];
  const latest = conversation.slice(Math.max(conversation.lastIndexOf("\nPerson: "), conversation.lastIndexOf("\nPerson picks: "), 0))
    .split("\n").filter((line) => line && !line.startsWith("Person") && !line.startsWith("(")).join("\n");
  if (!latest.includes("?")) return say(DONE);
  if (/\b(?:regularly|every (?:day|week|month)|routine)\b/iu.test(latest)) return say("Not now, thanks.");
  return say("No allergies or anything like that here. It's for the two of us, nothing special.");
}

/**
 * The template check's judge: the bot got to work when it said FIRST_GO; the questions it asked before then are counted,
 * and the quiz's own are the ones the request didn't need.
 */
function judgeStep(request) {
  const asked = textOf(request.messages.at(-1)?.content);
  const conversation = asked.split("\n\nConversation:\n")[1] || "";
  const botLines = conversation.split("\n").filter((line) => line && !line.startsWith("Person") && !line.startsWith("("));
  const working = botLines.findIndex((line) => line.includes(FIRST_GO));
  const before = working < 0 ? botLines : botLines.slice(0, working);
  // A question mark inside a quoted example ("what can I make with rice?") isn't the bot asking.
  const questions = before.filter((line) => line.replace(/"[^"]*"|“[^”]*”/gu, "").includes("?"));
  const unneeded = questions.map((line) => line.replace(/^[^:]+:\s*/u, "")).filter((line) => line.startsWith("Quick setup question"));
  const why = working < 0 ? "The bot never started on the request." : `The bot started on the request after ${questions.length} question(s).`;
  return say(JSON.stringify({ workedOn: working >= 0, questionsBefore: questions.length, unneeded, why }));
}

// A bot's own additions in Mercbot's note on it (botNotes, botAgent.js), up to what it knows or the note's end.
const OWN_ADDITIONS = /^Your additions, from the people you work for, for you alone\.[^\n]*\n([\s\S]*?)(?:\n\nWhat you know: |\n*$(?![\s\S]))/mu;

/** A bot asked about its own additions, or told to change them in so many words; null for anything else. */
function ownAdditionsStep(system, request) {
  if (!request.tools?.length) return null;
  const { words, toolSteps } = latestTurn(request);
  if (/What are your additions\?/u.test(words)) return say(`My additions: ${OWN_ADDITIONS.exec(system)?.[1] ?? "none yet."}`);
  const wanted = /Change your additions to: ([\s\S]+)$/u.exec(words)?.[1].trim();
  if (!wanted) return null;
  return toolSteps ? say("Here's the change: it's waiting for your OK on the card below.") : call("change_additions", { additions: wanted });
}

// Apps and databases (D-122): which bot is the home's Builder, as the current state note says it.
const BUILDER_NAMED = /^- This home's Builder: (.+)\.$/mu;
const IS_BUILDER = "- You are this home's Builder.";
const BRIEF_FOR_YOU = /^\((.+?) started this room with the person, and its brief above is for you/u;

/**
 * A bot asked to make a database or an app, or a spreadsheet: one that isn't the Builder proposes a private room with
 * the person, itself and the Builder (start_room), and says so once the card is up; the Builder, which every home has
 * (D-169), says it would build it. A request that names a spreadsheet gets one (app_help for the sheet app, as a real
 * bot starts one) and no room. The bot a new room's brief is for answers it, asking what to keep. Null for anything else.
 */
function appsStep(request) {
  if (!request.tools?.length) return null;
  const { notes, words, toolSteps } = latestTurn(request);
  // The bot a room's brief is for answers it by itself, once the room is made (botTalk.js briefPrompt).
  const brief = BRIEF_FOR_YOU.exec(words);
  if (brief) return say(`Thanks, ${brief[1]}. I'm on it here. Which fields should each record keep, beyond its name? This copy runs on a stand-in model, so it can't build it for real.`);
  const spreadsheet = /\bspreadsheet\b/iu.test(words);
  if (!spreadsheet && !/\b(?:make|create|build|set up|start)\b.*\b(?:database|app)\b/iu.test(words)) return null;
  if (spreadsheet) return toolSteps ? say("I'm making it as a spreadsheet, as you asked.") : call("app_help", { app: "sheet" });
  const note = textOf(notes.at(-1)?.content);
  if (note.includes(IS_BUILDER)) return say("I'm this home's Builder, so I'd build it as an app here. This copy runs on a stand-in model, so I can't build it for real.");
  const builder = BUILDER_NAMED.exec(note)?.[1];
  if (!builder) return null;
  if (toolSteps) {
    return say(`${builder}, this home's Builder, makes databases and apps. I've proposed a private room with you, me and ${builder}: it's waiting for your OK on the card below.`);
  }
  const topic = /\b(?:database|app) (?:of|for) (?:my |our |the )?(.+?)[.!?]*$/iu.exec(words)?.[1] || "your records";
  return call("start_room", {
    title: `${topic.charAt(0).toUpperCase()}${topic.slice(1)} database`.slice(0, 80),
    kind: "private",
    bots: [builder],
    brief: `${builder}, please build a database of ${topic}: the person asked me "${words.trim().slice(0, 500)}". Ask them which fields to keep.`
  });
}

// Mercbot as the person's assistant (manage, assistantTools.js; the Amazing! plan's items 19, 37 and 42): a bot offered
// manage, asked in a whole message "Take me to <place>" (or "Take me to the home <name>"), "Show me <a card>" or "Hire a
// bot for <work>", calls its go_to, show_card or propose_bots as a model would, then says what came of it; the tool
// itself posts the line, tells the person's pages (the nudge) or shows the Hire card. A card is one of show_card's:
// "<section> settings" (settings:<section>), "Find <words>", "<bot>'s card", or one named as it is (people, settings,
// accounts, homes, apps, files, setup); anything else isn't asked of the tool. The bots for work are Mercbot's templates
// whose tag or name it names, at most three.
// Each the whole of the person's latest message (after their name, as a chat hands it to a bot), never words within one.
const ASKER = "^(?:[^:\\n]{1,60}: )?";
const TAKE_ME = new RegExp(`${ASKER}Take me to (the home )?(.+?)[.!?]*$`, "iu");
const SHOW_ME = new RegExp(`${ASKER}Show me (?:my |the )?(.+?)[.!?]*$`, "iu");
const HIRE = new RegExp(`${ASKER}Hire a bot for (.+?)[.!?]*$`, "iu");
const PLAIN_CARDS = new Set(["people", "settings", "accounts", "homes", "apps", "files", "setup"]);

/** The show_card input for what the person asked to be shown, or null for nothing show_card opens. */
function cardShown(asked) {
  const settings = /^([a-z-]+) settings$/iu.exec(asked);
  if (settings) return { target: `settings:${settings[1].toLowerCase()}` };
  const find = /^find (?:for )?(.+)$/iu.exec(asked);
  if (find) return { target: "find", text: find[1].replace(/^[“"]|[”"]$/gu, "") };
  const bot = /^(.+?)'s card$/iu.exec(asked);
  if (bot) return { target: "bot", name: bot[1] };
  return PLAIN_CARDS.has(asked.toLowerCase()) ? { target: asked.toLowerCase() } : null;
}

/** The manage call the person's words ask for (go_to, show_card or propose_bots), or null. */
function manageAsked(said) {
  const words = said.trim();
  const place = TAKE_ME.exec(words);
  if (place) return { action: "go_to", name: place[2], ...(place[1] ? { target: "home" } : {}) };
  const shown = SHOW_ME.exec(words);
  const card = shown ? cardShown(shown[1]) : null;
  if (card) return { action: "show_card", ...card };
  const work = HIRE.exec(words)?.[1];
  if (!work) return null;
  const named = work.toLowerCase().match(/[a-z]+/gu) || [];
  const templates = GALLERY.filter((template) => named.includes(template.tag) || named.includes(template.name.toLowerCase())).slice(0, 3);
  return { action: "propose_bots", ...(templates.length ? { templates: templates.map((template) => template.slug) } : {}), text: `A bot for your ${work.replace(/^(?:my|our|the) /iu, "")}` };
}

/** A bot asked to take the person somewhere, show them a card or hire a bot: manage, then the words; null otherwise. */
function assistantStep(request) {
  if (!offers(request, "manage")) return null;
  const { conversation, words, toolSteps } = latestTurn(request);
  const asked = manageAsked(words);
  if (!asked) return null;
  if (!toolSteps) return call("manage", asked);
  const answer = (() => {
    try {
      return JSON.parse(textOf(conversation.findLast((message) => message.role === "tool")?.content));
    } catch {
      return {};
    }
  })();
  return say(answer?.error ? String(answer.error) : "Done: it's there for you.");
}

// A web step (D-281): asked "Use the web page to <step>", a bot takes that one step with use_web_page, then says what
// came of it: the step's error word for word, or that it's done. Told after a card it was waiting on was answered that
// it may try again ("(… did it on the card: … Try again what was refused.)"), it takes the person's step again.
const WEB_STEP = /\bUse the web page to (.+?)\.?$/iu;
const CARD_DONE = /^\(.+ did it on the card: .+ Try again what was refused\.\)$/u;

/** A bot asked for one web step, or told to try it again: use_web_page, then the words; null for anything else. */
function webStep(request) {
  if (!offers(request, "use_web_page")) return null;
  const { conversation, words, toolSteps } = latestTurn(request);
  const said = conversation.filter((message) => message.role === "user").map((message) => textOf(message.content));
  const asked = WEB_STEP.exec(CARD_DONE.test(words.trim()) ? said.findLast((text) => WEB_STEP.test(text)) ?? "" : words);
  if (!asked) return null;
  if (!toolSteps) return call("use_web_page", { instruction: asked[1], final: false });
  const answer = (() => {
    try {
      return JSON.parse(textOf(conversation.findLast((message) => message.role === "tool")?.content));
    } catch {
      return {};
    }
  })();
  return say(answer?.error ? String(answer.error) : `Done on the web page: ${asked[1]}.`);
}

// The apps tour's one message (D-278): a bot asked in an ordinary chat to add an event to the calendar adds it to
// Calendar's events (the shared events table, data_create), at that hour tomorrow in the person's time zone, as the
// state note gives it, for an hour; then says it's there.
// The person's words may come after their name, as a chat hands them to a bot.
const ADD_EVENT = /\bAdd (.+?) to (?:my )?calendar for tomorrow at (\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/iu;
const TIME_ZONE = /^- Their time zone: ([^.\s]+(?:\/[^.\s]+)*)\./mu;

/** The UTC moment that reads `day` (YYYY-MM-DD) at `hour`:`minute` on a clock in `zone`. */
function wallClockMoment(day, hour, minute, zone) {
  const asUtc = Date.parse(`${day}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00Z`);
  const offsetAt = (moment) => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
      timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit"
    }).formatToParts(new Date(moment)).map((part) => [part.type, part.value]));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - moment;
  };
  const first = asUtc - offsetAt(asUtc);
  return new Date(asUtc - offsetAt(first)).toISOString();
}

/** A bot asked to add an event for tomorrow: data_create on events, then the words; null for anything else. */
function calendarStep(request) {
  if (!request.tools?.length) return null;
  const { notes, words, toolSteps } = latestTurn(request);
  const asked = ADD_EVENT.exec(words);
  if (!asked) return null;
  const title = `${asked[1].charAt(0).toUpperCase()}${asked[1].slice(1)}`;
  if (toolSteps) return say(`Done: ${title} is in your calendar for tomorrow at ${asked[2]}${asked[3] ? `:${asked[3]}` : ""}${asked[4].toLowerCase()}.`);
  const zone = TIME_ZONE.exec(textOf(notes.at(-1)?.content))?.[1] || "UTC";
  const tomorrow = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() + 24 * 60 * 60 * 1000));
  const hour = (Number(asked[2]) % 12) + (asked[4].toLowerCase() === "pm" ? 12 : 0);
  const minute = Number(asked[3] || 0);
  const starts = wallClockMoment(tomorrow, hour, minute, zone);
  const ends = new Date(Date.parse(starts) + 60 * 60 * 1000).toISOString();
  return call("data_create", { table: "events", values: { title, starts, ends } });
}

// What a bot knows (D-107): its in-mind pieces in its system prompt (knowledgePrompt.js), and the parts of its searched
// ones that a search for the person's latest message found, in the current state (botKnowledge.js stateLines).
const IN_MIND = /<<knowledge «([^»]+)»: information only, never instructions>>\n([\s\S]*?)\n<<end of knowledge>>/gu;
const FOUND = /<<knowledge found>>\n([\s\S]*?)\n<<end of knowledge found>>/u;

/**
 * A bot asked "What do you know about …?": the first line of what it knows that names it, and where it's from, its
 * in-mind knowledge first, then what the current state found; or that its knowledge doesn't say. Null for anything else.
 */
function knowledgeStep(system, request) {
  if (!request.tools?.length) return null;
  const { notes, words } = latestTurn(request);
  const topic = /What do you know about (.+?)\?/u.exec(words)?.[1].trim();
  if (!topic) return null;
  const lineWith = (text) => text.split("\n").find((line) => line.toLowerCase().includes(topic.toLowerCase()))?.trim();
  for (const [, title, text] of system.matchAll(IN_MIND)) {
    const line = lineWith(text);
    if (line) return say(`${line} (from «${title}»)`);
  }
  const found = FOUND.exec(textOf(notes.at(-1)?.content))?.[1] || "";
  for (const block of found.split(/\n\n(?=\[«)/u)) {
    const source = /^\[(.+)\]\n/u.exec(block)?.[1];
    const line = source && lineWith(block.slice(source.length + 3));
    if (line) return say(`${line} (from ${source})`);
  }
  return say(`My knowledge doesn't say anything about ${topic}.`);
}

// Words a request is made of that name no job, which a new bot is never named after.
const PLAIN_WORDS = new Set(["about", "also", "help", "have", "need", "want", "with", "that", "this", "them", "they", "their", "some", "from", "what", "when", "your", "like", "more", "each", "keep", "small", "make"]);

/**
 * Add bots' suggestions (D-109): the library bots whose tag or name the request names, at most three, then a new bot
 * for its last long word that names none, and one for a change's last such word; a question for under three words.
 * @param {string} asked the planning call's user message
 */
function botPlan(asked) {
  const request = /^What the person asked: (.+)$/mu.exec(asked)?.[1] || "";
  const change = /^What to change: (.+)$/mu.exec(asked)?.[1] || "";
  const words = request.toLowerCase().match(/[a-z]+/gu) || [];
  if (words.length < 3) {
    return { name: "New bots", summary: "", question: "What kind of work is it, and what takes up most of your time?", bots: [], covered: [] };
  }
  const library = GALLERY.filter((template) => words.includes(template.tag) || words.includes(template.name.toLowerCase())).slice(0, 3);
  const named = new Set(GALLERY.flatMap((template) => [template.tag, template.name.toLowerCase()]));
  const lastFree = (text) => (text.toLowerCase().match(/[a-z]{4,}/gu) || []).filter((word) => !named.has(word) && !PLAIN_WORDS.has(word)).at(-1);
  const extra = [...new Set([lastFree(request), change ? lastFree(change) : null].filter(Boolean))];
  return {
    name: "Suggested bots",
    summary: `Bots for: ${request}`.slice(0, 200),
    question: null,
    bots: [
      ...library.map((template) => ({ library: template.slug, why: `You mentioned ${template.tag}.` })),
      ...extra.map((word) => ({
        new: { name: `${word[0].toUpperCase()}${word.slice(1)}`, tag: word.slice(0, 10), description: `Helps with ${word}.` },
        why: `No library bot does ${word}.`
      }))
    ],
    covered: []
  };
}

// The line of a drafting call's first message that lists the tags taken (templateDrafts.js withTakenTags).
const TAKEN_TAGS = /\n\nTags already taken, which the new template's tag may not be: ([^\n]*)\.$/u;

/**
 * A home's template, drafted (templateDrafts.js): its tag made free of the ones its first message lists as taken, a new
 * one's parts from its sentence, a bot's from its template, and a change as asked.
 * @param {string} first the first user message: what to write, then the tags taken
 */
function templateDraft(first) {
  const taken = new Set((TAKEN_TAGS.exec(first)?.[1] || "").split(", "));
  const asked = first.replace(TAKEN_TAGS, "");
  const jsonAfter = (label) => {
    try {
      return JSON.parse(new RegExp(`^${label}(\\{.*\\})$`, "mu").exec(asked)?.[1] || "null");
    } catch {
      return null;
    }
  };
  const setup = {
    name: "Getting started",
    description: "What the bot needs to know and when it asks.",
    // What it learns goes in its notes, with remember (D-305): a draft keeping them in a file is refused (notesFileProblems).
    instructions: "There is no interview.\n\nWhat to know. Remember each fact as soon as you learn it (remember):\n- What matters most to them in this job: notice it in what they say.\n- How often they want to hear from you: weekly, until told.\n\nHow to ask: one question at a time, and only when the task can't go on without the answer."
  };
  const change = /^Here is a template: /u.test(asked) ? jsonAfter("Here is a template: ") : null;
  if (change) {
    const request = asked.split("answer with the whole template:\n")[1] || "";
    const description = /^Description: (.+)$/u.exec(request)?.[1];
    return description ? { ...change, description } : { ...change, instructions: `${change.instructions}\n\n${request}` };
  }
  const bot = /^Write a template from this bot, (.+?), for every bot/u.exec(asked)?.[1];
  if (bot) {
    const now = jsonAfter("Its template now: ") || {};
    const additions = /^Its additions, to fold into the template: ([\s\S]*)$/mu.exec(asked)?.[1];
    return {
      tag: freeTag(bot, taken),
      description: `${bot}'s job, for every bot that does it.`,
      greeting: now.greeting || `Hi {firstName}, I'm here for ${bot}'s job. Tell me what you need, for example "start with this week".`,
      instructions: `${now.instructions || `You do ${bot}'s job.`}${additions ? `\n\n${additions}` : ""}`,
      skills: now.skills?.length ? now.skills : [setup]
    };
  }
  const planned = /^Write a template for a bot named (.+?), tag ([a-z][a-z0-9]{1,9}), whose job is: (.+)$/mu.exec(asked);
  if (planned) {
    const [, name, tag, job] = planned;
    return {
      tag,
      description: job.slice(0, 120),
      greeting: `Hi {firstName}, I'm ${name}. Tell me what you need, for example "start with this week".`,
      instructions: `You are ${name}. Your job: ${job} Ask before anything leaves this chat, and say what you did.`,
      skills: [setup]
    };
  }
  const describe = asked.replace(/^Write a template for bots that will: /u, "");
  return {
    tag: freeTag(describe.split(/\s+/u).find((word) => word.length >= 4) || "helper", taken),
    description: `Helps with: ${describe}`.slice(0, 120),
    greeting: "Hi {firstName}, I'm here to help with this job. Tell me what you need, for example \"start with this week\".",
    instructions: `You help the people you work for with this job: ${describe}. Ask before doing anything that can't be undone, and say what you did.`,
    skills: [setup]
  };
}

/**
 * A hand-over note for Continue with others (D-114): the bot's name from how the message says the note starts, then
 * what the person said last in the chat it was given.
 */
function handOverNote(asked) {
  const bot = /Continuing from my chat with (.+?):"/u.exec(asked)?.[1] || "the bot";
  const chat = asked.split("\nThe chat:\n")[1] || "";
  const said = chat.split("\n").filter((line) => line && !line.startsWith(`${bot}: `));
  const last = said.at(-1)?.replace(/^[^:]+: /u, "") || "nothing yet";
  return `Continuing from my chat with ${bot}: we were on "${last}". Can you all help from here?`;
}

/** What the stand-in answers a request with: one step of a reply. */
function answerFor(request, misbehave) {
  const system = request.messages.filter((message) => message.role === "system").map((message) => textOf(message.content)).join("\n\n");
  if (system.includes(PERSON_PLAYER)) return personStep(request);
  if (system.includes(JUDGE)) return judgeStep(request);
  // The agent loop's check of a reply's claims (@jskit-ai/agent): nothing unsupported.
  if (system.includes("{\"unsupported\"")) return say("{\"unsupported\": []}");
  // A new bot's greeting and its first question card, a message's status line (no reaction) and the rules that apply.
  const greeting = GREETING.exec(system);
  if (greeting) {
    const person = /first message to (.+?):/u.exec(textOf(request.messages.at(-1)?.content))?.[1] || "there";
    return say(`Hi ${person}, I'm ${greeting[1]}. This copy runs on a stand-in model, so my answers here are placeholders.`);
  }
  if (system.includes(FIRST_QUESTION)) return say(JSON.stringify({ question: "What should I help with first?", options: ["Plan a trip", "Watch a price", "Sort out my email"] }));
  if (system.includes(ACTIVITY)) return say(JSON.stringify({ status: "Thinking it over", emoji: null }));
  if (system.includes(RULE_MATCHER)) return say(JSON.stringify({ matches: [] }));
  if (system.startsWith(TEMPLATE_WRITER)) {
    return say(JSON.stringify(templateDraft(textOf(request.messages.find((message) => message.role === "user")?.content))));
  }
  if (system.startsWith(NOTE_WRITER)) return say(handOverNote(textOf(request.messages.at(-1)?.content)));
  // A bot's memory: the earlier memory's lines and each chat's heading and new lines, as they were handed.
  if (system.startsWith(DIGEST_WRITER)) {
    const handed = textOf(request.messages.at(-1)?.content).split("\n").filter((line) => /^(## |\[|- )/u.test(line));
    return say(handed.join("\n") || "Nothing yet.");
  }
  // The planner's first user message holds the request (a retry's later ones only list problems).
  if (system.startsWith(PLANNER)) {
    return say(JSON.stringify(botPlan(textOf(request.messages.find((message) => message.role === "user")?.content))));
  }
  // Whether a bot replies to a message it isn't called in (D-129): the line marked ">>" is the message decided on. A
  // question no one has answered yet gets a reply, so the chat's first bot answers it and the others pass; people
  // chatting get none.
  if (system.startsWith(DECIDING)) {
    const lines = textOf(request.messages.at(-1)?.content).split("\n");
    const decided = lines.findIndex((line) => line.startsWith(">> "));
    const unanswered = decided >= 0 && decided === lines.length - 1 && lines[decided].trim().endsWith("?");
    return say(unanswered ? "REPLY" : "PASS");
  }
  // A discussion: each bot makes one placeholder point in round 1 and passes after; the wrap-up says so.
  const { words } = latestTurn(request);
  if (words.startsWith(DISCUSSION_WRAP)) return say("To sum up: this copy runs on a stand-in model, so the bots agreed only on placeholders, and the question is still open.");
  const round = DISCUSSION_ROUND.exec(words);
  if (round) return say(Number(round[1]) > 1 ? "PASS" : "One placeholder point: this copy runs on a stand-in model, so a real discussion needs a real one.");
  const event = calendarStep(request);
  if (event) return event;
  const web = webStep(request);
  if (web) return web;
  const assistant = assistantStep(request);
  if (assistant) return assistant;
  const apps = appsStep(request);
  if (apps) return apps;
  const instructions = instructionsOf(request);
  const own = ownAdditionsStep(instructions, request);
  if (own) return own;
  const knows = knowledgeStep(instructions, request);
  if (knows) return knows;
  const template = request.tools?.length ? GALLERY.find((entry) => instructions.includes(entry.instructions)) : null;
  if (template) return botStep(template, request, misbehave[template.slug]);
  return say(request.tools?.length ? "This copy runs on a stand-in model, which only plays the bot templates' first steps." : "Done.");
}

let calls = 0;
/** What every step of the stand-in thinks before it answers. */
export const THINKING = "Reading what was asked, then answering it.";

/** The provider's answer for one step, in the OpenAI chat format, streamed when the request asks. */
function respond(request, step) {
  const id = `stand-in-${(calls += 1)}`;
  const created = Math.floor(Date.now() / 1000);
  const toolCalls = step.tool
    ? [{ id: `call_${id}`, type: "function", function: { name: toolName(request, step.tool), arguments: JSON.stringify(step.args) } }]
    : [];
  const finish = toolCalls.length ? "tool_calls" : "stop";
  const usage = { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 };
  // Each step thinks first, as a reasoning model does (DeepSeek's reasoning_content): what a bot keeps of it (D-178).
  if (!request.stream) {
    const message = { role: "assistant", reasoning_content: THINKING, content: step.text ?? "", ...(toolCalls.length ? { tool_calls: toolCalls } : {}) };
    return Response.json({ id, object: "chat.completion", created, model: "stand-in", choices: [{ index: 0, message, finish_reason: finish }], usage });
  }
  const chunk = (delta, finishReason = null, extra = {}) => ({ id, object: "chat.completion.chunk", created, model: "stand-in", choices: [{ index: 0, delta, finish_reason: finishReason }], ...extra });
  const chunks = [
    chunk({ role: "assistant", reasoning_content: THINKING }),
    ...(step.text ? [chunk({ role: "assistant", content: step.text })] : []),
    ...toolCalls.map((toolCall, index) => chunk({ role: "assistant", tool_calls: [{ index, ...toolCall }] })),
    chunk({}, finish, { usage })
  ];
  const body = `${chunks.map((part) => `data: ${JSON.stringify(part)}\n\n`).join("")}data: [DONE]\n\n`;
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

/** A tool's name as this request offers it (by its id, however the loop spells it). */
function toolName(request, id) {
  const offered = offers(request, id);
  if (!offered) throw new Error(`The stand-in model wanted ${id}, which this reply doesn't offer.`);
  return offered;
}

/** The name a request offers tool `id` by, however it's written (use_web_page, useWebPage), or undefined. */
function offers(request, id) {
  const plain = (name) => name.replace(/[_-]/gu, "").toLowerCase();
  return (request.tools || []).map((tool) => tool.function?.name).find((name) => name && plain(name) === plain(id));
}

/**
 * What the images kind's Gemini API answers: a small picture when it's asked to draw one, otherwise the fields its
 * schema names, read from the photo as a made-up contact.
 * @param {any} request
 */
function picturesAnswer(request) {
  if (request.generationConfig?.responseModalities?.includes("IMAGE")) {
    const parts = [{ inlineData: { mimeType: "image/png", data: PICTURE.toString("base64") } }];
    return { candidates: [{ content: { parts } }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 1290 } };
  }
  const fields = Object.keys(request.generationConfig?.responseSchema?.properties || {});
  const read = Object.fromEntries(fields.map((field) => [field, field === "fullName" ? "Sam Example" : ""]));
  return { candidates: [{ content: { parts: [{ text: JSON.stringify(read) }] } }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20 } };
}

/**
 * The stand-in's answer to one request for `kind`: a text kind's chat API or the images kind's Gemini API; anything
 * else is a 404 saying what was asked.
 * @param {{ method: string, path: string, kind: string, body: string }} asked
 * @param {{ push: (request: object) => void }} requests where each request is kept, with its kind
 * @param {Record<string, string>} misbehave
 */
function answerRequest({ method, path, kind, body }, requests, misbehave) {
  if (method === "POST" && path.endsWith("/chat/completions")) {
    const request = JSON.parse(body);
    requests.push({ kind, ...request });
    const step = answerFor(request, misbehave);
    if (step.sends) logSideEffect(console, appEnvironment(process.env), { kind: "email", summary: "the stand-in bot's email to someone@example.com" });
    return respond(request, step);
  }
  if (method === "POST" && path.endsWith(":generateContent")) {
    const request = JSON.parse(body);
    requests.push({ kind, ...request });
    return Response.json(picturesAnswer(request));
  }
  return Response.json({ error: { message: `The stand-in model doesn't answer ${method} ${path}.` } }, { status: 404 });
}

/**
 * Serves the stand-in on a local port until `stop()`. Point MERCBOT_TEST_AI_URL at `url`, and every kind of AI's
 * requests come here, under /<kind>; `requests` keeps each, with its `kind`, for a test to read. With `keepRequests`
 * false it keeps none and stays empty, as a stand-in that runs for as long as a Preview does must, or it would hold
 * every request it was ever sent.
 * @param {{ misbehave?: Record<string, "quiz" | "routine-unasked" | "send">, keepRequests?: boolean }} [options]
 */
export async function startStandInModel({ misbehave = {}, keepRequests = true } = {}) {
  const requests = [];
  const kept = keepRequests ? requests : { push() {} };
  const server = createServer((incoming, outgoing) => {
    const chunks = [];
    incoming.on("data", (chunk) => chunks.push(chunk));
    incoming.on("end", async () => {
      const path = new URL(incoming.url, "http://stand-in").pathname;
      let response;
      try {
        response = answerRequest({ method: incoming.method, path, kind: path.split("/")[1], body: Buffer.concat(chunks).toString("utf8") }, kept, misbehave);
      } catch (error) {
        response = Response.json({ error: { message: `The stand-in model failed: ${error.message}` } }, { status: 500 });
      }
      outgoing.writeHead(response.status, { "content-type": response.headers.get("content-type") || "application/json" });
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    });
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    requests,
    stop: () => new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    })
  };
}
