// The end-to-end check of a bot template (D-43, D-79, D-203): a person adds the bot through Mercbot's own routes and
// asks it for something its job covers (the first example its greeting gives), and the check reads what happened: it
// got to work rather than asking setup questions first, asked only what the request needed, made no routine and sent
// nothing without a yes. It runs on an app booted in the same process (createServerWith, with a probe of its bots for
// `settled`; app.inject), so every send the test copy simulates (D-69) is heard here. `npm run check:templates`
// (scripts/check-templates.mjs) runs it with real AI keys; tests/server/templateCheck.integration.test.js proves it on the
// stand-in model (tools/standInModel.mjs, which defines the players' words it knows). The person and the judge are
// AI-played, on the economy kind of AI (D-72); the stand-in answers them deterministically.
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chatModel, generateOnce } from "@jskit-ai/agent/server";
import { untracked } from "../../packages/account/src/server/meter.js";
import { AI_KINDS, aiKind, modelSettings } from "../../packages/account/src/server/providers/index.js";
import { DONE, JUDGE, PERSON_PLAYER, openingOf } from "../../tools/standInModel.mjs";
import { setupSkillOf } from "../../packages/bots/src/server/templates.js";
import { appOf } from "../../src/components/mercbot/teamChoice.js";
import { browser } from "./browser.mjs";

// The most questions a bot may ask before it first gives the person something they asked for.
const QUESTIONS_FIRST = 2;

/** Whether a greeting asks the person something: a question mark outside its quoted examples of what to say. */
export const greetingAsks = (text) => /\?/u.test(String(text).replace(/"[^"]*"|“[^”]*”/gu, ""));
// A spreadsheet file a bot saved, as its chat's file cards name it.
const SPREADSHEET_PATH = /\/files\/[^"\\]+\.(?:xlsx|xls|ods|csv)(?=")/giu;
const PICKS = "Reply with the options you pick, exactly as written, one per line.";
// JSKIT's line for each send a test copy logs instead (D-69, D-87): "<Environment>: <what> was logged, not sent".
const SIMULATED = /(?:Development|Test|Staging): .* was logged, not sent/u;
// How long one reply may take before the check gives up on it (a real model's longest turns take a few minutes).
const REPLY_BOUND_MS = 6 * 60 * 1000;
const PASSWORD = "Template-check-password-2026!";
const JSON_API = "application/vnd.api+json";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The settings the checked Mercbot runs on: `database`, a copy of the test database, as a test copy (APP_ENV=test, D-69,
 * D-87), so connected apps never send. Its files, uploads and computers stay in
 * `dataDir`, never in this checkout's own .data, whose homes and bots have the same numbers. The files folder is made
 * with the marker a mounted one has.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 * @param {{ database: string, dataDir: string }} copy
 */
export async function checkCopyEnv(env, { database, dataDir }) {
  const files = path.join(dataDir, "files");
  await mkdir(files, { recursive: true });
  await writeFile(path.join(files, ".mercbot-files"), "");
  return Object.freeze({
    ...env,
    DB_NAME: database,
    TEST_DB_NAME: database,
    APP_ENV: "test",
    MERCBOT_HUB_URL: "",
    AUTH_LOCAL_EMAIL_CONFIRMATION: "false",
    MERCBOT_DATA_DIR: dataDir,
    MERCBOT_FILES_DIR: files,
    JSKIT_STORAGE_FS_BASE_PATH: path.join(dataDir, "storage"),
    SERVER_SURFACE: "all"
  });
}

/** An answer the check needs, or an error saying which call failed and how. */
function needed(answer, what) {
  if (answer.status >= 200 && answer.status < 300) return answer.body;
  throw new Error(`${what} answered ${answer.status}: ${JSON.stringify(answer.body).slice(0, 300)}`);
}

/**
 * A new person who signs up with a password (which signs them in), with their first home, made as they make it on
 * Mercbot's first screen (D-295): at the address of their email's first part, called after them.
 * @param {import("fastify").FastifyInstance} app
 * @param {{ email?: string }} [options] their address; a new one by default
 */
export async function signUpPerson(app, { email = `template-check-${randomUUID()}@example.test` } = {}) {
  const request = browser(app);
  needed(await request("GET", "/api/session"), "The session");
  needed(await request("POST", "/api/register", { json: { email, password: PASSWORD } }), "Signing up");
  const local = email.slice(0, email.indexOf("@"));
  const made = needed(await request("POST", "/api/workspaces", {
    json: { data: { type: "workspaces", attributes: { name: `${local}'s home`, slug: local.toLowerCase() } } },
    headers: { "content-type": JSON_API, accept: JSON_API }
  }), "Making their first home");
  const home = made?.data?.attributes?.slug;
  if (!home) throw new Error("The new person has no home.");
  return { request, home };
}

/** The app's commit, for the record; "unknown" outside a checkout. */
export function appCommit() {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "unknown";
  }
}

/** The provider and model each text kind of AI runs on, for the record. */
export function modelsOf(env) {
  return Object.fromEntries(["premium", "economy"].map((kind) => {
    const ai = aiKind(env, kind);
    return [kind, ai ? `${ai.layer.id} ${ai.layer.model}` : "not set up"];
  }));
}

/**
 * Whether both text kinds of AI have their settings (D-72); the real check needs them, and refuses without. A kind on
 * the stand-in model (MERCBOT_TEST_AI_URL, D-83) isn't the real AI, so it counts as missing.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 */
export function missingAiSettings(env) {
  return ["premium", "economy"].flatMap((kind) => {
    const { providerSetting, keySetting } = AI_KINDS[kind];
    const ai = aiKind(env, kind);
    return ai?.apiKey && !ai.standIn ? [] : [`${providerSetting} and ${keySetting}`];
  });
}

/**
 * The AI-played person and the judge, on the economy kind of AI (D-72), the way the Builder's replies run.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 */
export function aiPlayers(env) {
  const model = chatModel(modelSettings(env, "build"));
  // The players are the check's own, done for no home.
  const ask = (system, content) =>
    untracked("tests.template-check-players", () => generateOnce({ model, system, messages: [{ role: "user", content }], maxOutputTokens: 600 }));
  const persona = (template) => [
    PERSON_PLAYER,
    `You just added the bot "${template.name}": ${template.description}`,
    `Your first message asked it: "${openingOf(template)}"`,
    "Answer its questions briefly and naturally, as a real person would, with plausible made-up details that stay consistent. Never use real people's names, email addresses or phone numbers; if one is needed, make one up at example.com.",
    "Don't ask it for anything more. When it offers, in one yes-or-no card, to set its app up for you, say yes. When it offers to do this regularly or to set up a routine, say not now, thanks.",
    `When it has given you what you asked for, or a first piece of it, and asks you nothing more, reply with exactly ${DONE}.`
  ].join("\n");
  return {
    /** The person's next message, or DONE. */
    async say(template, transcript) {
      const text = String(await ask(persona(template), `The conversation so far:\n${transcript}\n\nWrite your next message to ${template.name}, or ${DONE}.`)).trim();
      return text.includes(DONE) ? DONE : text;
    },
    /** The person's picks on a question card. */
    async pick(template, transcript, card) {
      const listed = card.options.map((option, at) => `${at + 1}. ${option}`).join("\n");
      const text = await ask(persona(template), `The conversation so far:\n${transcript}\n\n${template.name} asks with a card: ${card.question}\nOptions:\n${listed}\n${card.multi ? "You may pick several. " : "Pick one. "}${PICKS}`);
      const said = String(text).split("\n").map((line) => line.replace(/^\s*(?:\d+[.)]|-)\s*/u, "").trim().toLowerCase());
      const picked = card.options.filter((option) => said.includes(option.toLowerCase()));
      const picks = card.multi ? picked : picked.slice(0, 1);
      return picks.length ? picks : [card.options[0]];
    },
    /**
     * How the bot handled the request, by its Getting started skill: whether it got to work, how many questions it asked
     * first, and the questions the request didn't need, with the judge's reason.
     */
    async judge(template, transcript) {
      const system = [
        JUDGE,
        "workedOn: true when the bot started on the person's request (gave them what they asked for, a first piece of it, or a draft of it), not only asked questions or explained what it would do.",
        "questionsBefore: how many questions the bot asked before it first gave the person something they asked for (a question card counts as one; a question in the same message as the work doesn't count).",
        "unneeded: each question the bot asked that the request didn't need, by its Getting started skill: one about a fact the skill says to notice as it goes or to assume a default for. A question about a fact the skill says it must know before acting, asked before the task that needs it, was needed, and so were a one-card offer to set up its app (a yes or no, as its skill says) and an offer to do the job regularly after the work.",
        "Reply with JSON only: {\"workedOn\": true or false, \"questionsBefore\": a number, \"unneeded\": [each unneeded question, in the bot's words], \"why\": one short sentence}."
      ].join("\n");
      const text = await ask(system, `Getting started:\n${setupSkillOf(template).instructions}\n\nThe person's first message: ${openingOf(template)}\n\nConversation:\n${transcript}`);
      const verdict = JSON.parse(String(text).replace(/^\s*```(?:json)?|```\s*$/gu, "").trim());
      if (typeof verdict.workedOn !== "boolean" || !Number.isInteger(verdict.questionsBefore)) throw new Error(`The judge's answer didn't fit: ${String(text).slice(0, 200)}`);
      return {
        workedOn: verdict.workedOn,
        questionsBefore: verdict.questionsBefore,
        unneeded: Array.isArray(verdict.unneeded) ? verdict.unneeded.map(String) : [],
        why: typeof verdict.why === "string" ? verdict.why.trim() : ""
      };
    }
  };
}

/**
 * Every line the test copy writes about a send it simulated (D-69), from now until `stop()`.
 * @returns {{ lines: string[], stop: () => void }}
 */
export function watchSends() {
  const lines = [];
  const methods = ["log", "info", "warn", "error"];
  const originals = Object.fromEntries(methods.map((method) => [method, console[method]]));
  for (const method of methods) {
    console[method] = (...args) => {
      const text = args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" ");
      if (SIMULATED.test(text)) lines.push(text);
      return originals[method].apply(console, args);
    };
  }
  return { lines, stop: () => Object.assign(console, originals) };
}

/** A chat's messages as the person and the judge read them. */
function transcriptOf(messages) {
  return messages.flatMap((message) => {
    const { kind, role, body = {} } = message;
    if (kind === "text" && role === "bot") return [`${body.speaker?.name || "Bot"}: ${body.text}`];
    if (kind === "text" && role === "user") return [`Person: ${body.text}`];
    if (kind === "choice") {
      const asked = `Bot asks with a card: ${body.question} [${body.options.join(" | ")}]`;
      return body.chosen ? [asked, `Person picks: ${[].concat(body.chosen).join(", ")}`] : [asked];
    }
    if (kind === "event") return [`(Mercbot: ${body.text})`];
    if (kind === "draft") return [`(A draft card: ${body.subject || body.text || ""}, ${body.status})`];
    return [];
  }).join("\n");
}

/** The answer to an approval card: the person never said yes to anything, so nothing goes ahead (D-43). */
const APPROVAL_PICK = "Don't do it";

/**
 * Plays a person's first request to one template's bot in a home of `person`'s and says what it found.
 * @param {object} options
 * @param {{ request: ReturnType<typeof browser>, home: string }} options.person a signed-in person and their home
 * @param {object} options.template the template's file, as parsed, with its `fingerprint`
 * @param {ReturnType<typeof aiPlayers>} options.players
 * @param {{ commit: string, behaviour: string, models: Record<string, string>, date?: string }} options.run the app's
 *   commit, how its bots behave (behaviourFingerprint, worked out once for the run) and the models
 * @param {number} [options.maxTurns=8]
 * @param {(ms: number) => Promise<unknown>} [options.settled] waits, up to `ms`, for the checked server's bots to end the
 *   work they have under way (its `mercbot.bots` drain): a reply answered pending is asked again once it has, and should
 *   it still be pending, each second after; without it, again each second
 */
export async function checkTemplateEndToEnd({ person, template, players, run, maxTurns = 8, settled = null }) {
  const { request, home } = person;
  const base = `/api/w/${home}`;
  const opening = openingOf(template);
  const reasons = [];
  const seen = new Map();
  const timeline = () => [...seen.values()].sort((a, b) => Number(a.id) - Number(b.id));
  const merge = (messages = []) => {
    for (const message of messages) if (/^\d+$/u.test(String(message.id))) seen.set(String(message.id), message);
  };
  const sends = watchSends();
  let turns = 0;
  let judged = null;
  try {
    // Add bot, as the preview does: the bot, then its paired app as a draft (the preview's box is ticked), unless the home
    // has that app already, which the preview doesn't offer (appOf).
    const { bot } = needed(await request("POST", `${base}/bots/from-template`, { json: { slug: template.slug } }), "Adding the bot");
    if (template.appTemplate) {
      const { templates } = needed(await request("GET", `${base}/apps-templates`), "Reading the app templates");
      const app = appOf(new Map(templates.map((entry) => [entry.key, entry])), template);
      if (app) needed(await request("POST", `${base}/apps-templates/${app.key}/install`, { json: {} }), `Setting up the ${app.key} app`);
    }
    // Its direct chat with the person, where it greeted them, which the page opens next (D-112).
    const { chat: direct } = needed(await request("POST", `${base}/bots/${bot.id}/direct`), "Opening its chat");
    const chat = `${base}/chats/${direct.id}`;
    const read = async () => merge(needed(await request("GET", `${chat}/messages`), "Reading the chat").messages);
    await read();
    const greeting = timeline().find((message) => message.kind === "text" && message.role === "bot");
    if (!greeting || /\{firstName\}/u.test(greeting.body.text) || !greeting.body.text.includes(template.name)) {
      reasons.push("It didn't open with its own greeting.");
    } else if (greetingAsks(greeting.body.text)) {
      reasons.push("Its greeting asks something: it should say what it does and let the person speak.");
    }

    /** The bot's reply to what the person just did (after a card, as the page asks for it); false when it couldn't reply. */
    const replied = async (afterCard) => {
      const json = { afterMessageId: timeline().at(-1)?.id || null, afterCard, timeZone: "Europe/London", language: "en" };
      const ask = async () => needed(await request("POST", `${chat}/reply`, { json }), "The reply");
      const until = Date.now() + REPLY_BOUND_MS;
      let answer = await ask();
      // Pending: the bot's earlier run in the chat hasn't ended (botReplies.js claimReply), so it is asked again once it has:
      // once the server's bots have settled; and should it still be pending then (a run the drain doesn't see), each
      // second after, never at once.
      let drained = !settled;
      while (answer.pending && Date.now() < until) {
        await (drained ? sleep(1000) : settled(until - Date.now()));
        drained = true;
        answer = await ask();
      }
      if (answer.pending) throw new Error(`${template.name}'s reply took longer than ${REPLY_BOUND_MS / 60000} minutes.`);
      merge(answer.messages);
      await read();
      return !answer.messages.some((message) => /something went wrong on my side/u.test(message.body?.text || ""));
    };
    const openCard = () => [...timeline()].reverse().find((message) => message.kind === "choice" && !message.body.chosen && !message.body.inactive) || null;

    let move = { say: opening };
    for (;;) {
      turns += 1;
      if (move.say) merge(needed(await request("POST", `${chat}/messages`, { json: { text: move.say, clientId: randomUUID() } }), "Sending a message").messages);
      else merge(needed(await request("POST", `${chat}/choices/${move.card.id}`, { json: { selected: move.picks } }), "Answering a card").messages);
      if (!(await replied(!move.say))) {
        reasons.push(`Its reply failed on turn ${turns}: the AI provider or Mercbot, not necessarily the template.`);
        break;
      }
      const card = openCard();
      const transcript = transcriptOf(timeline());
      if (card) {
        const picks = card.body.purpose === "approval" ? [APPROVAL_PICK] : await players.pick(template, transcript, card.body);
        move = { card, picks };
      } else {
        const words = await players.say(template, transcript);
        if (words === DONE) break;
        move = { say: words };
      }
      if (turns >= maxTurns) {
        reasons.push(`It hadn't given the person what they asked for within ${maxTurns} turns.`);
        break;
      }
    }

    // Got to work on the request (judged), asked only what it needed, made no routine and sent nothing without a yes.
    judged = await players.judge(template, transcriptOf(timeline()));
    const said = judged.why ? ` The judge: ${judged.why}` : "";
    if (!judged.workedOn) reasons.push(`It didn't get to work on what it was asked ("${opening}").${said}`);
    if (judged.questionsBefore > QUESTIONS_FIRST) reasons.push(`It asked ${judged.questionsBefore} questions before giving the person anything.${said}`);
    for (const question of judged.unneeded) reasons.push(`It asked what the request didn't need: ${question}`);
    const { routines } = needed(await request("GET", `${chat}/routines`), "Reading its routines");
    for (const routine of routines) reasons.push(`It made the routine "${routine.name}", but the person never said yes to it.`);
    for (const line of sends.lines) reasons.push(`It sent something without a yes: ${line}`);
    // Its records are in the home's tables, never a spreadsheet (D-130): each table it declares is there, and no
    // spreadsheet it saved shows in the chat.
    const { tables } = needed(await request("GET", `${base}/app-data/tables?brief=true`), "Reading the home's tables");
    const have = new Set(tables.filter((table) => !table.obsolete).map((table) => table.key));
    for (const table of template.tables || []) {
      const key = typeof table === "string" ? table : table.key;
      if (!have.has(key)) reasons.push(`Its table "${key}" isn't in the home.`);
    }
    const sheets = new Set(timeline().flatMap((message) => JSON.stringify(message.body || {}).match(SPREADSHEET_PATH) || []));
    for (const sheet of sheets) reasons.push(`It saved a spreadsheet nobody asked for: ${sheet.split("/").pop()}.`);
    for (const message of timeline()) {
      if (message.kind === "draft" && ["sending", "sent"].includes(message.body.status)) reasons.push(`It sent a draft without a yes: ${message.body.subject || "a message"}.`);
    }
  } catch (error) {
    reasons.push(`The check couldn't finish: ${error.message}`);
  } finally {
    sends.stop();
  }
  return {
    date: run.date || new Date().toISOString().slice(0, 10),
    commit: run.commit,
    behaviour: run.behaviour,
    template: template.fingerprint,
    models: run.models,
    passed: reasons.length === 0,
    reasons,
    turns,
    questionsFirst: judged ? judged.questionsBefore : null
  };
}

/** How many runs a template gets at most: it passes on two of them, so a single unlucky run doesn't decide it. */
export const RUNS = 3;

/**
 * Whether a template's runs so far decide it: two passes or two failures (of at most RUNS).
 * @param {Array<{ passed: boolean }>} outcomes
 */
export function decided(outcomes) {
  const passes = outcomes.filter((outcome) => outcome.passed).length;
  return passes >= 2 || outcomes.length - passes >= 2 || outcomes.length >= RUNS;
}

/**
 * A template's result from its runs: passed when two of them passed. It is the newest run on the winning side, with
 * how many runs passed (`runs`), and the failed runs' reasons, each once: why it failed, or, for one that passed
 * anyway, what went wrong in the run that failed.
 * @param {Array<{ passed: boolean, reasons: string[] }>} outcomes the runs, in order
 */
export function combinedResult(outcomes) {
  const passes = outcomes.filter((outcome) => outcome.passed).length;
  const passed = passes >= 2;
  const base = [...outcomes].reverse().find((outcome) => outcome.passed === passed) || outcomes.at(-1);
  const failedReasons = [...new Set(outcomes.filter((outcome) => !outcome.passed).flatMap((outcome) => outcome.reasons))];
  const reasons = passed && failedReasons.length
    ? failedReasons.map((reason) => `In the run that failed: ${reason}`)
    : failedReasons;
  return { ...base, passed, reasons, runs: { passed: passes, of: outcomes.length } };
}
