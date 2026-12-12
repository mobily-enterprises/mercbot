import assert from "node:assert/strict";
import test from "node:test";
import { setupSkillOf, templateBody, templateProblems } from "../../packages/bots/src/shared/templateBody.js";

// A bot template's body and its rules (D-98), as the server keeps a home's template and the draft screen shows it: each
// rule gives its problem at its part, in the words the person reads.
const SETUP = { name: "Getting started", description: "What to learn.", instructions: "1. Ask what grows." };
const BODY = { tag: "garden", description: "Keeps the garden.", greeting: "Hi {firstName}.", instructions: "You keep the garden.", skills: [SETUP] };

test("a template as it should be has no problems", () => {
  assert.deepEqual(templateProblems(BODY), []);
});

test("instructions of up to 8,000 characters are kept", () => {
  assert.deepEqual(templateProblems({ ...BODY, instructions: "x".repeat(8000) }), []);
});

test("instructions over 8,000 characters say how long they may be", () => {
  assert.deepEqual(templateProblems({ ...BODY, instructions: "x".repeat(8001) }), [{ field: "instructions", text: "Up to 8,000 characters." }]);
});

test("a skill with no name asks for one of up to 60 characters", () => {
  assert.deepEqual(templateProblems({ ...BODY, skills: [SETUP, { ...SETUP, name: "  " }] }), [{ field: "skills.1.name", text: "A name of up to 60 characters." }]);
});

test("a skill's name over 60 characters says how long it may be", () => {
  assert.deepEqual(templateProblems({ ...BODY, skills: [SETUP, { ...SETUP, name: "n".repeat(61) }] }), [{ field: "skills.1.name", text: "A name of up to 60 characters." }]);
  assert.deepEqual(templateProblems({ ...BODY, skills: [SETUP, { ...SETUP, name: "n".repeat(60) }] }), []);
});

test("a home's template with no skills asks for 1 to 6", () => {
  assert.deepEqual(templateProblems({ ...BODY, skills: [] }), [
    { field: "skills", text: "1 to 6 skills." },
    { field: "setup", text: "What the bot needs to know is missing: a skill named Getting started." }
  ]);
});

test("a library template with no skills asks for at least one", () => {
  assert.deepEqual(templateProblems({ ...BODY, skills: [] }, { description: 240, skills: Infinity }), [
    { field: "skills", text: "At least one skill." },
    { field: "setup", text: "What the bot needs to know is missing: a skill named Getting started." }
  ]);
});

test("a skill named set up, setup, first-run or first run is the template's Getting started skill", () => {
  for (const name of ["Set up", "Setup", "First-run checks", "First run"]) {
    assert.equal(setupSkillOf({ skills: [{ name: "Weekly plan" }, { name }] })?.name, name, name);
  }
  assert.equal(setupSkillOf({ skills: [{ name: "Weekly plan" }] }), undefined);
});

test("a template body keeps each of its parts trimmed", () => {
  assert.deepEqual(
    templateBody({ tag: " garden ", description: " Keeps it. ", greeting: "Hi {firstName}.\n", instructions: "\n You keep the garden. \n", skills: [{ name: " Setup ", description: " What. ", instructions: " 1. Ask. " }] }),
    { tag: "garden", description: "Keeps it.", greeting: "Hi {firstName}.", instructions: "You keep the garden.", skills: [{ name: "Setup", description: "What.", instructions: "1. Ask." }] }
  );
});

test("a template body's part that isn't text is empty", () => {
  assert.deepEqual(
    templateBody({ tag: 7, description: 12, greeting: null, instructions: { text: "x" }, skills: [{ name: ["Setup"], description: false, instructions: 3 }, null] }),
    {
      tag: "",
      description: "",
      greeting: "",
      instructions: "",
      skills: [{ name: "", description: "", instructions: "" }, { name: "", description: "", instructions: "" }]
    }
  );
});

test("a template body from anything but an object is empty", () => {
  for (const value of [null, "garden", 3]) {
    assert.deepEqual(templateBody(value), { tag: "", description: "", greeting: "", instructions: "", skills: [] }, String(value));
  }
});
