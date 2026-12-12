import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { toolSchema } from "@jskit-ai/agent/server";
import { instructionsFor } from "../../packages/bots/src/server/botAgent.js";
import { buildCommandTools } from "../../packages/bots/src/server/commandTools.js";
import { TEMPLATES_DIR } from "../../packages/bots/src/server/templateResults.js";
import { templateFiles } from "../../packages/bots/src/server/templates.js";
import { APP, skillFiles } from "../support/skillFiles.mjs";

// A bot's command line reaches the public internet through Mercbot's gateway (D-126), so nothing a bot reads may tell
// it otherwise: its standing rules, the run_command tool, Mercbot's skills, the connected apps' skills and the
// templates. A bot told its commands had no internet told a person it couldn't clone their website's repository.

// Each way of telling a bot its commands can't reach the internet or install anything.
const NO_INTERNET = [
  /\bno internet\b/iu,
  /\bwithout (?:the )?internet\b/iu,
  /\bno network\b/iu,
  /\bnothing (?:can be|to) install/iu,
  /\bcan(?:'|no)t (?:be )?install/iu,
  /\bdownload it with your browser\b/iu
];

/**
 * The run_command tool as a bot in a chat gets it, the same words in every kind of chat (D-274), on a copy without its
 * GitHub App or, with `github`, with one (D-128); `viaBot` for work another bot asked for.
 */
const runCommandOf = (github = false, viaBot = false) => buildCommandTools({
  files: { shell: {} }, place: {}, homeId: "1", botId: "2", chatBotId: "3", userId: "4", viaBot,
  before: [], attempted: [], saved: new Set(), call: {},
  integrations: { connections: { github: { ready: () => github } } }, githubRepos: {}, botName: "Ada", after: []
}).runCommand;

test("nothing a bot reads says its command line has no internet or can't install anything", () => {
  const said = [
    { file: "botAgent.js (instructionsFor)", text: instructionsFor({ id: "1", name: "Ada" }) },
    { file: "commandTools.js (run_command)", text: runCommandOf().description },
    ...skillFiles().map((file) => ({ file, text: readFileSync(path.join(APP, file), "utf8") })),
    ...templateFiles().map((file) => ({ file, text: readFileSync(path.join(TEMPLATES_DIR, file), "utf8") }))
  ];
  // The rules, the tool, and each source's files: a known one of each among them.
  const files = said.map((entry) => entry.file);
  assert.deepEqual(files.slice(0, 2), ["botAgent.js (instructionsFor)", "commandTools.js (run_command)"]);
  for (const known of ["packages/bots/skills/command-line.md", "plugins/notion/skill.md", "accessibility-checker.json"]) {
    assert.equal(files.includes(known), true, `${known} is read`);
  }
  for (const { file, text } of said) {
    for (const pattern of NO_INTERNET) assert.doesNotMatch(text, pattern, file);
  }
});

test("the run_command tool and a bot's rules say what its commands reach, and that installs last one command", () => {
  for (const text of [runCommandOf().description, instructionsFor({ id: "1", name: "Ada" })]) {
    assert.match(text, /reaches the public internet through Mercbot's gateway/u);
    assert.match(text, /git clone over https/u);
    assert.match(text, /npm or pip/u);
    assert.match(text, /same clean toolbox/u);
    assert.match(text, /no ssh/u);
    assert.match(text, /can't push/u);
  }
  assert.match(readFileSync(path.join(APP, "packages/bots/skills/command-line.md"), "utf8"), /reaches the public internet through Mercbot's gateway/u);
});

test("with the copy's GitHub App, run_command names a repository to push to, and says to open pull requests (D-128)", () => {
  const tool = runCommandOf(true);
  assert.ok(tool.inputSchema.shape.github, "run_command takes the repository");
  assert.equal(runCommandOf().inputSchema.shape.github, undefined, "without the app it has no github field");
  for (const text of [tool.description, instructionsFor({ id: "1", name: "Ada" }), readFileSync(path.join(APP, "packages/bots/skills/command-line.md"), "utf8")]) {
    assert.match(text, /clone a private one, push a branch/u);
    assert.match(text, /gh pr create/u);
    assert.match(text, /branch rule/u);
    assert.match(text, /default branch only when they ask/u);
  }
  assert.doesNotMatch(tool.description, /can't push/u);
});

test("work another bot asked for never signs in to GitHub, even on a copy with its GitHub App (D-128)", async () => {
  const tool = runCommandOf(true, true);
  assert.deepEqual(await tool.execute({ why: "Pushing", script: "git push", github: "pat/site" }), { error: "Commands can't sign in to GitHub here." });
});

test("run_command reads the same, words and input, in a person's own turn and in work another bot asked for (D-274)", () => {
  // Staging, 7 Dec: a request's tools left the shared start at run_command wherever its words were that work's own.
  const shown = (tool) => JSON.stringify({ description: tool.description, input: toolSchema(tool.inputSchema) });
  for (const github of [false, true]) {
    assert.equal(shown(runCommandOf(github, true)), shown(runCommandOf(github, false)), `with the GitHub App: ${github}`);
  }
});
