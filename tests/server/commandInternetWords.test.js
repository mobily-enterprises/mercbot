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
  assert.ok(runCommandOf().description.includes(
    "It reaches the public internet through Mercbot's gateway, as your browser does: git clone over https, downloads with curl, Python or Node, and packages installed with npm or pip for the job. Each run starts from the same clean toolbox, so what it installs outside your folders is gone next time. It has no ssh (use a repository's https:// address) and no GitHub sign-in, so it can't push."
  ), "run_command's words");
  const rules = instructionsFor({ id: "1", name: "Ada" });
  for (const sentence of [
    "It reaches the public internet through Mercbot's gateway, as your browser does: git clone over https for a public repository (there's no ssh, so use its https:// address), downloads with curl, Python or Node, and packages installed with npm or pip for the job.",
    "Each command starts from the same clean toolbox, so what it installs outside your folders is gone next time; a project's own node_modules in its folder stays.",
    "Where run_command has no github, it has no GitHub sign-in, so it can't push: when changes are ready, give the person the changed files or a patch."
  ]) assert.ok(rules.includes(sentence), `the bot's rules say: ${sentence}`);
  assert.ok(readFileSync(path.join(APP, "packages/bots/skills/command-line.md"), "utf8").includes(
    "- The internet: the command line reaches the public internet through Mercbot's gateway, as the browser does (never private or local addresses, or mail ports).\n"
  ), "the command-line skill's words");
});

test("with the copy's GitHub App, run_command names a repository to push to, and says to open pull requests (D-128)", () => {
  const tool = runCommandOf(true);
  assert.ok(tool.inputSchema.shape.github, "run_command takes the repository");
  assert.equal(runCommandOf().inputSchema.shape.github, undefined, "without the app it has no github field");
  const said = {
    run_command: [tool.description, [
      "To work on one of the person's GitHub repositories (clone a private one, push a branch, gh pr create, gh issue), name it in github (owner/name): that command runs with gh and git signed in to GitHub for that repository alone, as Mercbot's GitHub App, and the key ends with it.",
      "Work on a branch of your own and open a pull request; push to the default branch only when they ask you to, and suggest protecting it with a branch rule on GitHub."
    ]],
    rules: [instructionsFor({ id: "1", name: "Ada" }), [
      "To work on one of the person's GitHub repositories (clone a private one, push a branch, gh pr create), name it in run_command's github (owner/name) when the tool has it: that command runs with gh and git signed in to that repository alone, and the first time the person gets a card to let you use it, so stop and wait for their answer.",
      "Work on a branch of your own and open a pull request; push to the default branch only when they ask, and suggest protecting it with a branch rule."
    ]],
    skill: [readFileSync(path.join(APP, "packages/bots/skills/command-line.md"), "utf8"), [
      "name the repository there, github: OWNER/REPO, and that one command runs with gh and git signed in to it alone, so you can clone a private one, push a branch, and gh pr create, gh issue or gh run view.",
      "Work on a branch of your own (git switch -c fix-typo), commit, git push -u origin fix-typo, then gh pr create --fill. Push to the default branch only when they ask you to, and suggest they protect it with a branch rule on GitHub, so a pull request is the only way in."
    ]]
  };
  for (const [where, [text, sentences]] of Object.entries(said)) {
    for (const sentence of sentences) assert.ok(text.includes(sentence), `${where} says: ${sentence}`);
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
