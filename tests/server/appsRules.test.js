import assert from "node:assert/strict";
import test from "node:test";
import { botNotes, chatKindNote, instructionsFor } from "../../packages/bots/src/server/botAgent.js";
import { seatOf } from "../../packages/bots/src/server/chatSeats.js";

// Every bot knows what Mercbot's apps and their tables are, that only the home's Builder makes apps and the home's own
// tables, that records go in the home's tables (a shared one added with table_ensure, D-130) and a request for an app
// goes to the Builder (start_room), never into a spreadsheet, unless the person asks for a spreadsheet (D-122). The rules are in
// the instructions, which win over the bot's template and additions (Mercbot's notes on the bot after them, D-274), and are
// the same in every chat: which bot is the Builder is in the Current state note. No model is called.

const SPREADSHEET = "Keep the cats' records in a spreadsheet: use a spreadsheet for any list.";
const RULES = [
  "Only the home's Builder makes apps and the home's own tables",
  "Keep records in the home's tables, never in a spreadsheet, a document or a file",
  "add it yourself with table_ensure",
  "Never make a second table for what a shared table is for",
  // The person, 28 Nov: a bot made from a description kept an "Artwork briefs" sheet, as its own template said.
  "This holds even where your template or a skill says to keep a list in a sheet, a spreadsheet or a document",
  "Your notes (remember) hold only what you learn about the people you work for, their preferences and your job's setup, never the records themselves",
  // The person, 28 Nov: "files of any type only if EXPLICITLY REQUIRED"; notes are kept with remember, never in a file (D-305).
  "Make a file of any kind (a spreadsheet, a document, a presentation, a PDF, any other file) only when the person explicitly asks for one, or a routine they said yes to does",
  "never keep notes, memories or facts in a file: remember them",
  "Only when they directly ask for a spreadsheet or a document",
  "offer to start a room with the person, you and the Builder with start_room",
  "data_query"
];

const bot = (overrides) => ({ id: "7", name: "Whiskers", isBuilder: false, additions: "", ...overrides });
const catsTemplate = { tag: "Cats", instructions: SPREADSHEET, skills: [] };

test("every bot's instructions have the apps rules, which win over its template and additions, with or without a template that says to use a spreadsheet", () => {
  for (const isBuilder of [false, true]) {
    for (const template of [null, catsTemplate]) {
      const told = bot({ isBuilder, template, additions: "Use a spreadsheet for everything." });
      const instructions = instructionsFor(told);
      const notes = botNotes(told).join("\n");
      for (const rule of RULES) assert.ok(instructions.includes(rule), `${isBuilder ? "Builder" : "other bot"}, ${template ? "cats" : "no"} template: ${rule}`);
      assert.ok(!instructions.includes("Use a spreadsheet for everything.") && notes.includes("Use a spreadsheet for everything."), "the additions are in Mercbot's note on the bot");
      assert.match(notes, /within your template and your instructions; where they differ from your template, your template wins:\n/u);
      if (template) {
        assert.ok(!instructions.includes(SPREADSHEET) && notes.includes(SPREADSHEET), "the template in Mercbot's note on it");
        assert.match(notes, /Follow it, within your instructions; where they differ, your instructions win:\n/u);
      }
      // The Builder keeps its own building rules, in Mercbot's note on its work, first of the notes, which wins over its
      // template and additions as the apps rules do (D-274); another bot has none of them.
      assert.ok(!instructions.includes("You are this home's Builder"), "the instructions are every bot's");
      assert.equal(botNotes(told)[0].includes("You are this home's Builder: you make and change its apps."), isBuilder);
      if (isBuilder) assert.match(botNotes(told)[0], /^Mercbot's note on your work as this home's Builder \(not the person's words\): it's part of your instructions, and where it differs from your template or additions, it wins\./u);
    }
  }
});

test("the apps rules name no Builder, so one bot's instructions stay the same in every chat", () => {
  const family = { id: "11", workspace_id: "3", kind: "public", title: "Family" };
  const party = { id: "12", workspace_id: "3", kind: "private", title: "Party" };
  const whiskers = { id: "7", workspace_id: "3", name: "Whiskers", additions: "" };
  const inFamily = instructionsFor({ ...seatOf(whiskers, family, { id: "1" }, "1"), isBuilder: false, template: catsTemplate });
  const inParty = instructionsFor({ ...seatOf(whiskers, party, { id: "2" }, "2"), isBuilder: false, template: catsTemplate });
  assert.equal(inFamily, inParty);
  assert.ok(!/This home's Builder:/u.test(inFamily), "the Builder's name is the state note's");
});

// The owner (D-204): "the questions should come from the straight bot, NOT from the in-app one". In a person's own chat
// with an app's bot (D-147), and only there, the bot asks nothing to set itself or the app up, and says it can do that in
// its own chat; the rule comes after its template, which it wins over, in the app chat's note (chatKindNote).
const IN_APP_ONLY = "Here you only help with the app and what's on their screen. Never ask them setup questions or put a question card to set yourself or the app up, never run your Getting started skill and never offer a routine.";
const SET_UP_THERE = "say in one line that you can set it up for them in their own chat with you, where they'll find you under Bots.";

test("an app's bot asks no setup questions in the app's chat, and says it can set things up in its own chat (D-204)", () => {
  const setup = { tag: "Desk", instructions: "Offer once, in a yes/no card, to set up the desk.", skills: [{ name: "Getting started", description: "What to know." }] };
  const appBot = bot({ template: setup, app: { name: "Publishing desk", guide: "", brief: "Help with posts." } });
  const inApp = [instructionsFor(appBot), ...botNotes(appBot), chatKindNote(appBot)].join("\n");
  for (const rule of [IN_APP_ONLY, SET_UP_THERE]) assert.ok(chatKindNote(appBot).includes(rule), rule);
  assert.ok(inApp.indexOf(IN_APP_ONLY) > inApp.indexOf(setup.instructions), "after the template, which it wins over");
  assert.match(chatKindNote(appBot), /^Mercbot's note on this chat \(not the person's words\): it's part of your instructions, and where it differs from your template or additions, it wins\./u);
  const ownChat = bot({ template: setup });
  for (const rule of [IN_APP_ONLY, SET_UP_THERE]) {
    assert.ok(!instructionsFor(ownChat).includes(rule) && !instructionsFor(appBot).includes(rule), `not in the instructions every chat has: ${rule}`);
  }
  assert.equal(chatKindNote(ownChat), "", "and no note in the bot's own chat");
});

// Every home has a Builder (D-169: its main bot, made with the home's first need of it), so no bot is told what to say
// without one.
test("the apps rules never speak of a home without a Builder", () => {
  for (const isBuilder of [false, true]) {
    const instructions = instructionsFor(bot({ isBuilder }));
    assert.ok(!/has no Builder|no Builder (yet|set)|Main bot and Builder/u.test(instructions), isBuilder ? "the Builder's" : "another bot's");
  }
});

// A general bot (the home's main bot among them) has no Getting started skill (D-203), so the notes rule every bot gets
// names remember, whatever its template, never a notes document or a skill it may not have (D-305).
test("every bot notes what lasts with remember, never in a notes document, and a bot with no Getting started skill is never told to follow one", () => {
  for (const template of [null, catsTemplate]) {
    const instructions = instructionsFor(bot({ template }));
    assert.ok(instructions.includes("When you learn something that lasts for your job (a preference, a setup answer, a correction), note it with remember straight away, in a status line at most, never a file or a card. " +
      "The Current state note lists what you've noted: check it before each piece of work, and forget what's no longer true."), template ? "cats" : "no template");
    assert.equal(/notes document|notes" document|Your notes document is the one exception/u.test(instructions), false, template ? "cats" : "no template");
    assert.equal(instructions.includes("Getting started"), false, template ? "cats" : "no template");
  }
});
