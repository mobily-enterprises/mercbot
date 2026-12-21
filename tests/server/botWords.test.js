import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { TEMPLATES_DIR } from "../../packages/bots/src/server/templateResults.js";
import { setupSkillOf, templateFiles } from "../../packages/bots/src/server/templates.js";
import { APP, skillFiles } from "../support/skillFiles.mjs";

// What bots read about how Mercbot works, in their templates, teams and skills, speaks of chats (D-112): a bot is a
// member of the home that people talk to in chats, Public or Private, and what it makes in a chat belongs to that chat,
// in its folder, /files/chat. These checks read only the files, so they run whatever the rest of the bots' code does.

const templates = templateFiles().map((file) => ({ file, template: JSON.parse(readFileSync(path.join(TEMPLATES_DIR, file), "utf8")) }));

/** Everything a template says: its greeting, job, every skill and every routine. */
const wordsOf = (template) => [
  template.name,
  template.description,
  template.greeting,
  template.instructions,
  ...template.skills.flatMap((skill) => [skill.name, skill.description, skill.instructions]),
  ...template.routines.flatMap((routine) => [routine.name, routine.when, routine.what])
].join("\n");

// The chat model chats replaced, in the words a bot would take for real.
const OLD_MODEL = [
  [/\/files\/mine\b/u, "/files/mine (a chat's folder is /files/chat)"],
  [/\bnotebook\b/iu, "the home notebook"],
  [/\bas (?:a )?memor(?:y|ies)\b|\bSettings → Memory\b|\bwith remember\b/iu, "memories saved with remember"],
  [/\b(?:private|mixed|shared) (?:bots?|modes?)\b/iu, "a bot's mode"],
  [/\bShared tabs?\b|"You only"|\bYou only tab\b/u, "Shared tabs and You only"],
  [/\bgroup chats?\b|\bin a (?:room|group)\b/iu, "rooms and group chats"],
  [/\b(?:their|your) own chat\b/iu, "a person's own chat"]
];

test("no template, team or skill speaks of the chat model chats replaced", () => {
  const said = [
    ...templates.map(({ file, template }) => ({ file, text: wordsOf(template) })),
    { file: "teams.json", text: readFileSync(path.join(TEMPLATES_DIR, "teams.json"), "utf8") },
    ...skillFiles().map((file) => ({ file, text: readFileSync(path.join(APP, file), "utf8") }))
  ];
  // Every file in the folders, as the folders list them: a template or skill the reading leaves out fails here.
  const filesIn = (folder, kept) => readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isFile() && kept(entry.name)).map((entry) => entry.name).sort();
  assert.deepEqual(templates.map(({ file }) => file), filesIn(TEMPLATES_DIR, (name) => name.endsWith(".json") && name !== "teams.json"), "every template is read");
  assert.deepEqual(
    said.filter(({ file }) => file.startsWith("packages/bots/skills/")).map(({ file }) => file).sort(),
    filesIn(path.join(APP, "packages/bots/skills"), (name) => name.endsWith(".md")).map((name) => `packages/bots/skills/${name}`),
    "and Mercbot's skills"
  );
  assert.ok(said.some(({ file }) => file === "plugins/sedna/skill.md"), "and the connected accounts' skills");
  for (const { file, text } of said) {
    for (const [pattern, what] of OLD_MODEL) assert.doesNotMatch(text, pattern, `${file}: ${what}`);
  }
});

// A template's lasting facts (what it learns about the person as it goes, D-203) are the bot's own notes (D-305): it
// remembers each with remember as soon as it learns it, every turn lists them (routine runs included), and the bot
// checks them before every piece of work. No template keeps them in a notes document in the chat's folder any more.
test("every template remembers what it learns in its own notes, and checks them before working", () => {
  for (const { file, template } of templates) {
    assert.match(setupSkillOf(template).instructions, /\bRemember (?:each|every other) (?:fact|rule) as soon as you learn it \(remember\)/u, `${file}: its Getting started skill remembers each fact as it learns it`);
    assert.match(template.instructions, /\bCheck your notes before every piece of work\./u, `${file}: it checks them before working`);
    const words = wordsOf(template);
    assert.doesNotMatch(words, /notes" document|\bnotes document\b/u, `${file}: names no notes document`);
    assert.doesNotMatch(words, /\bin \/files\/chat as soon as you learn\b/u, `${file}: keeps no notes in /files/chat`);
  }
});

// Where a person installs a ready-made app, as they read it (D-202's BotApps): BotApp Center's Get BotApps tab. Apps has
// no Templates tab (Settings → Templates is the home's bot templates), so a bot that says "Apps, then Templates" sends
// them to the wrong place.
test("no template sends a person to install an app from a Templates tab under Apps", () => {
  for (const { file, template } of templates) {
    assert.doesNotMatch(wordsOf(template), /\bApps,? then Templates\b|\bApps → Templates\b|(?<!Bot)App Center\b/u, `${file}: an app is installed from BotApp Center, under Get BotApps`);
  }
  for (const slug of ["coach", "learner"]) {
    const { template } = templates.find(({ file }) => file === `${slug}.json`);
    assert.match(setupSkillOf(template).instructions, /\bsay an owner or admin can install it from BotApp Center, under Get BotApps\./u, `${slug}: says where`);
  }
});

// Apps are connected in Connect apps, for the whole home (help/computer-and-apps.md): "the bot's apps" is no screen, and
// "Apps" is BotApp Center's built apps, so a bot that sends a person there leaves them looking for it.
test("every template that says a person can connect an app names Connect accounts, never the bot's apps", () => {
  for (const { file, template } of templates) {
    const words = wordsOf(template);
    assert.doesNotMatch(words, /\bthe bot's apps\b|\bunder Apps\b/u, `${file}: an app is connected in Connect accounts`);
    for (const [said] of words.matchAll(/\bcan connect\b[^.\n]*/gu)) assert.match(said, /\bin Connect accounts\b/u, `${file}: "${said}"`);
  }
});
