import assert from "node:assert/strict";
import test from "node:test";
import { changeDraftPrompt, draftSystem, fromBotPrompt, newDraftPrompt, readDraft, withTakenTags } from "../../packages/bots/src/server/templateDrafts.js";
import { LIBRARY, LIBRARY_TAGS } from "../../packages/bots/src/server/templates.js";
import { templateProblems } from "../../packages/bots/src/shared/templateBody.js";

// What one drafting call sends (D-98, amended 20 November), as each of its three prompts is assembled from fixtures: a
// home with Mercbot's library and five templates of its own, one of Mercbot's templates as a bot's, its person's
// summary at the most a draft reads, and that template as the draft on the page. The character counts are reported,
// for the cost per call in docs/decisions.md (at about 4 characters a token).

const HOME_TAGS = ["garden", "pond", "bills", "kids", "trips"];
const PANTRY = LIBRARY.get("weekly-meal-planner");
const SUMMARY = "Pat plans vegetarian dinners for four, shops on Saturdays and asks for a list grouped by aisle. ".repeat(16).slice(0, 1500);
const ROUTINES = [{ name: "Weekly plan", schedule: "Sundays at 5pm (Europe/London)" }, { name: "Shopping list", schedule: "Saturdays at 8am (Europe/London)" }];

test("the three drafting prompts, assembled from fixtures, and their sizes", (context) => {
  const system = draftSystem();
  const taken = new Set([...LIBRARY_TAGS, ...HOME_TAGS]);
  const prompts = {
    system,
    new: newDraftPrompt("keep track of our garden: what to water, when to feed the plants and what needs doing each season"),
    "new, with the tags taken": withTakenTags(newDraftPrompt("keep track of our garden"), taken),
    "from-bot": fromBotPrompt({ name: "Kitchen", template: PANTRY, summary: SUMMARY, routines: ROUTINES }),
    "from-bot, 20,000 characters of additions folded in": fromBotPrompt({ name: "Kitchen", template: PANTRY, summary: SUMMARY, routines: ROUTINES, additions: "a".repeat(20000) }),
    change: changeDraftPrompt(PANTRY, "Make it plan lunches too, and keep the shopping list by aisle.")
  };
  const sizes = Object.fromEntries(Object.entries(prompts).map(([name, text]) => [name, text.length]));
  for (const [name, size] of Object.entries(sizes)) context.diagnostic(`${name}: ${size.toLocaleString("en")} characters (about ${Math.round(size / 4).toLocaleString("en")} tokens)`);

  // The system prompt is every home's (D-274) and shows one of Mercbot's templates whole; the first message names every
  // taken tag, the library's and the home's.
  for (const tag of HOME_TAGS) assert.doesNotMatch(system, new RegExp(`[ ,]${tag}[,.]`, "u"), tag);
  for (const tag of [...LIBRARY_TAGS, ...HOME_TAGS]) assert.match(prompts["new, with the tags taken"], new RegExp(`[ ,]${tag}[,.]`, "u"), tag);
  assert.ok(system.includes(JSON.stringify(LIBRARY.get("blog-article-desk").instructions)), "the example's instructions");
  // A new template's message is its sentence; a bot's carries its template, summary and routines; a change, the draft.
  assert.ok(prompts["from-bot"].includes(JSON.stringify(PANTRY.instructions)) && prompts["from-bot"].includes(SUMMARY));
  assert.ok(prompts.change.includes(JSON.stringify(PANTRY.greeting)));
  // The sizes the cost per call is worked from, each exact, as the fixtures and the code fix them: the system prompt about
  // 2,620 tokens (its example template is longer since D-203 spells out what its bot learns as it works), a change to
  // Pantry about 2,050. A prompt that changes changes its number here, and the cost note in docs/decisions.md with it.
  assert.deepEqual(sizes, {
    system: 10468,
    new: 134,
    "new, with the tags taken": 601,
    "from-bot": 9741,
    "from-bot, 20,000 characters of additions folded in": 29784,
    change: 8193
  });
});

test("an answer is read as a draft: its JSON, wherever it is in the answer, and the problems with it", () => {
  const taken = new Set(LIBRARY_TAGS);
  const body = { tag: "garden", description: "Keeps the garden.", greeting: "Hi {firstName}.", instructions: "You keep the garden.",
    skills: [{ name: "Setup interview", description: "What to ask.", instructions: "1. Ask what grows." }] };
  assert.deepEqual(readDraft(`Here it is:\n\`\`\`json\n${JSON.stringify({ ...body, extra: 1 })}\n\`\`\``, taken), { draft: body, problems: [] });
  assert.deepEqual(readDraft("No.", taken).problems, [{ field: "answer", text: "It isn't one JSON object." }]);
  assert.deepEqual(readDraft("[1, 2]", taken).problems, [{ field: "answer", text: "It isn't one JSON object." }]);
  assert.deepEqual(readDraft(JSON.stringify({ ...body, tag: "meals" }), taken).problems, [{ field: "tag", text: "Another template already has this tag." }]);
  // The rules are a library template's, with a home's one-line description of at most 120 characters.
  assert.deepEqual(templateProblems({ ...body, description: "x".repeat(121) }).map((problem) => problem.field), ["description"]);
  assert.deepEqual(templateProblems({ ...body, description: "Two\nlines." }).map((problem) => problem.field), ["description"]);
  const seven = Array.from({ length: 7 }, (_, index) => ({ ...body.skills[0], name: index ? `Skill ${index}` : "Setup interview" }));
  assert.deepEqual(templateProblems({ ...body, skills: seven }).map((problem) => problem.field), ["skills"]);
  assert.deepEqual(templateProblems({ ...body, skills: [{ ...body.skills[0], name: "Weekly plan" }] }).map((problem) => problem.field), ["setup"]);
  assert.deepEqual(templateProblems({ ...body, skills: [{ name: "Setup interview", description: "", instructions: "x".repeat(6001) }] }).map((problem) => problem.field), [
    "skills.0.description",
    "skills.0.instructions"
  ]);
});

// A bot made from a description keeps its records in the home's tables, as a library one does (D-130; the person, 28 Nov:
// one kept an "Artwork briefs" sheet): the writer is told so, and a draft naming a spreadsheet is written again.
test("a drafted template keeps its records in the home's tables, never a sheet", () => {
  const taken = new Set(LIBRARY_TAGS);
  assert.match(draftSystem(), /go in the home's tables, never in a spreadsheet, a sheet or a document/u);
  const body = { tag: "artwork", description: "Keeps the artwork moving.", greeting: "Hi {firstName}.", instructions: "You keep the artwork moving.",
    skills: [{ name: "Setup interview", description: "What to ask.", instructions: "1. Ask what pieces are due.\n2. Save the pieces in the \"Artwork briefs\" sheet." }] };
  assert.deepEqual(readDraft(JSON.stringify(body), taken).problems, [
    { field: "instructions", text: "keeps records in a spreadsheet (\"Save the pieces in the \"Artwork briefs\" sheet\"): keep them in the home's tables" }
  ]);
  const tables = { ...body, skills: [{ ...body.skills[0], instructions: "1. Ask what pieces are due.\n2. Add each piece to the home's tables." }] };
  assert.deepEqual(readDraft(JSON.stringify(tables), taken).problems, []);
});

// A home's templates are written as Mercbot's own are since D-203: a greeting that asks nothing, Getting started first,
// no interview, a must-know fact asked just before the task that needs it, and a routine offered once, after a first
// good result.
test("the drafting call is told to write a bot that introduces itself and gets to work, with no interview", () => {
  const system = draftSystem();
  for (const rule of [
    "who it is and what it does in a sentence or two, then two or three quoted examples of what to say to it. It asks nothing.",
    "The first is named \"Getting started\": what the bot needs to know and when it asks, since it never interviews a new person",
    "the bot starts with whatever the person asks, straight away, and learns as it goes; Getting started begins \"There is no interview.\"",
    "a fact it must know before acting (an allergy, a spending limit) asked just before the task that needs it",
    "one question at a time, only when the task can't go on without it",
    "each routine offered once, after a first piece of work the person is happy with, and made only on their yes"
  ]) assert.ok(system.includes(rule), rule);
  assert.doesNotMatch(system, /setup interview|Setup interview|created paused/u);
});

// A home's template notes what its bot learns with remember, as Mercbot's own do since D-305: the writer is told so, and
// nothing it reads, its example template included, keeps notes in a document or in /files/chat.
test("the drafting call is told a bot notes what it learns with remember, never in a notes document", () => {
  const system = draftSystem();
  assert.ok(system.includes("lists what to know, each fact noted with remember as soon as it's learned (the bot's notes are read in every turn, routine runs included)"));
  assert.ok(system.includes("The bot's notes hold only what it learns about the person, their preferences and the job's setup."));
  assert.doesNotMatch(system, /notes\\?" document/u);
  assert.doesNotMatch(system, /notes[^.]*\/files\/chat/u);
});
