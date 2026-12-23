import assert from "node:assert/strict";
import test from "node:test";
import { sharedTemplateProblems } from "../../packages/bots/src/server/sharedTemplates.js";

// A shared bot is held to a home template's rules when it's added from its link (D-98, amended 2026-12-16), and each
// problem is a plain sentence about the bot, with the kind of problem it is. Each sentence is proved here on its own.

const GETTING_STARTED = { name: "Getting started", description: "What to know first.", instructions: "Ask what you need as you go." };
const good = (change = {}) => ({
  name: "Pantry",
  description: "Plans meals.",
  greeting: "Hi {firstName}, I'm Pantry.",
  instructions: "Plan the evening meals.",
  skills: [GETTING_STARTED],
  ...change
});

test("a shared bot good enough to be a home template has no problem", () => {
  assert.deepEqual(sharedTemplateProblems(good()), []);
});

test("a greeting past 600 characters is named with its length", () => {
  assert.deepEqual(sharedTemplateProblems(good({ greeting: `Hi {firstName}, ${"a".repeat(1200)}` })), [
    { kind: "greeting", text: "Its greeting is 1,216 characters; a shared bot's can have at most 600." }
  ]);
});

test("a greeting without {firstName} says where the person's name goes", () => {
  assert.deepEqual(sharedTemplateProblems(good({ greeting: "Hello there." })), [
    { kind: "greeting", text: "Its greeting doesn't say where the person's name goes ({firstName})." }
  ]);
});

test("a bot with no instructions is told it has none", () => {
  assert.deepEqual(sharedTemplateProblems(good({ instructions: "  " })), [{ kind: "no-instructions", text: "It has no instructions." }]);
});

test("more than six skills are named with their count", () => {
  const skills = [GETTING_STARTED, ...Array.from({ length: 6 }, (_, at) => ({ name: `Skill ${at}`, description: "Does it.", instructions: "Do it." }))];
  assert.deepEqual(sharedTemplateProblems(good({ skills })), [{ kind: "skills", text: "It has 7 skills; a shared bot can have at most 6." }]);
});

test("a bot with skills but no Getting started skill is told what that skill is for", () => {
  assert.deepEqual(sharedTemplateProblems(good({ skills: [{ name: "Plan", description: "Plans.", instructions: "Plan it." }] })), [
    { kind: "setup", text: "It has no Getting started skill, which says what it needs to know and when to ask." }
  ]);
});

test("a bot with no skills is told so once, never also for its missing Getting started skill", () => {
  assert.deepEqual(sharedTemplateProblems(good({ skills: [] })), [{ kind: "no-skills", text: "It has no skills yet." }]);
});

test("a skill's name, purpose and steps that are too long are each named with their length and the skill's name", () => {
  const skill = { name: `Plan ${"n".repeat(60)}`, description: "d".repeat(161), instructions: "s".repeat(6001) };
  const called = `"${skill.name.slice(0, 59)}…"`;
  assert.deepEqual(sharedTemplateProblems(good({ skills: [GETTING_STARTED, skill] })), [
    { kind: "skills", text: `The name of its skill ${called} is 65 characters; a skill's can have at most 60.` },
    { kind: "skills", text: `What its skill ${called} is for is 161 characters; a skill's can have at most 160.` },
    { kind: "skills", text: `The steps of its skill ${called} are 6,001 characters; a skill's can have at most 6,000.` }
  ]);
});

test("an unnamed skill with nothing in it is called by its place, and each empty part is named", () => {
  assert.deepEqual(sharedTemplateProblems(good({ skills: [GETTING_STARTED, { name: "", description: "", instructions: "" }] })), [
    { kind: "skills", text: "Its skill number 2 has no name." },
    { kind: "skills", text: "Its skill number 2 doesn't say what it's for." },
    { kind: "skills", text: "Its skill number 2 has no steps." }
  ]);
});

test("notes kept in a file are named where they are asked for: the greeting, the description or a skill", () => {
  const skills = [GETTING_STARTED, { name: "Plan", description: "Plans.", instructions: "Keep a meals notes document. Plan it." }];
  assert.deepEqual(sharedTemplateProblems(good({
    description: "Keeps a notes document.",
    greeting: "Hi {firstName}, I keep a notes document.",
    skills
  })), [
    { kind: "notes-file", text: "Its description tells the bot to keep notes in a file (\"Keeps a notes document\"); bots keep what they learn in their own notes now." },
    { kind: "notes-file", text: "Its greeting tells the bot to keep notes in a file (\"Hi {firstName}, I keep a notes document\"); bots keep what they learn in their own notes now." },
    { kind: "notes-file", text: "Its skill \"Plan\" tells the bot to keep notes in a file (\"Keep a meals notes document\"); bots keep what they learn in their own notes now." }
  ]);
});
