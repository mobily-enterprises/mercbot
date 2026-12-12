import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { createServerWith } from "../../server.js";
import { startStandInModel } from "../../tools/standInModel.mjs";
import { checkCopyEnv, signUpPerson } from "../support/templateCheck.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// A home's tone (D-276) through the routes of a real server: Neutral until its owners choose one; anyone in the home
// reads it, only its owners change it and each bot's own (an admin, a bot's maker and a member are refused, and another
// home's owner as JSKIT refuses a home they aren't in); Team lists each bot's own and the one its chats follow; and an
// owner's welcome chat asks it and saves the answer.

const settings = Object.freeze({
  ...testServerEnv(),
  AUTH_LOCAL_SESSION_SECRET: "home-tones-test-only-secret",
  AI_PREMIUM_PROVIDER: "together",
  AI_PREMIUM_API_KEY: "",
  AI_ECONOMY_PROVIDER: "deepinfra",
  AI_ECONOMY_API_KEY: "",
  AI_IMAGES_PROVIDER: "",
  AI_IMAGES_API_KEY: "",
  NODE_ENV: "test",
  APP_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "0"
});
const LONGHAND = "blog-article-desk";
const OWNERS_ONLY = { error: "Only the home's owners can change its tone.", code: "homes_tone_forbidden", params: {} };

let app;
let standIn;
let dataDir;
let knex;

before(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mercbot-home-tones-"));
  standIn = await startStandInModel();
  const runtimeEnv = await checkCopyEnv({ ...settings, MERCBOT_TEST_AI_URL: standIn.url }, { database: process.env.DB_NAME, dataDir });
  app = await createServerWith({ runtimeEnv });
  knex = await connectTestDatabase();
});

after(async () => {
  await knex?.destroy();
  await app?.close();
  await standIn?.stop();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

/** A new person, signed up with their own home (theirs as its owner), and their account's id. */
async function person() {
  const email = `home-tones-${randomUUID()}@example.test`;
  const signedUp = await signUpPerson(app, { email });
  const { id } = await knex("users").where({ email }).first();
  return { ...signedUp, userId: String(id) };
}

/**
 * An owner's home, with an admin and a member in it too, and its routes' start: one for the file, made when first asked
 * for (signing up is rate-limited, so the file signs up few people). Each test sets the tone it starts from itself, so it
 * runs alone as it runs after the others.
 */
let shared = null;
const homeWithPeople = () => (shared ??= peopleAtHome());
async function peopleAtHome() {
  const owner = await person();
  const [admin, member] = [await person(), await person()];
  const { id: homeId } = await knex("workspaces").where({ slug: owner.home }).first();
  await knex("workspace_memberships").insert([
    { workspace_id: homeId, user_id: admin.userId, role_sid: "admin", status: "active" },
    { workspace_id: homeId, user_id: member.userId, role_sid: "member", status: "active" }
  ]);
  return { owner, admin, member, homeId: String(homeId), base: `/api/w/${owner.home}` };
}

/** A route's status and body. */
const answer = async (who, method, url, json) => {
  const { status, body } = await who.request(method, url, json === undefined ? {} : { json });
  return { status, body };
};

/** The shared home as no owner has chosen its tone yet: none kept for it. */
async function noToneChosen() {
  const home = await homeWithPeople();
  await knex("home_tones").where({ workspace_id: home.homeId }).del();
  return home;
}

/** The shared home with `tone` chosen by its owner. */
async function toneChosen(tone) {
  const home = await homeWithPeople();
  assert.deepEqual(await answer(home.owner, "PATCH", `${home.base}/home-tone`, { tone }), { status: 200, body: { tone } });
  return home;
}

test("a home's tone is Neutral until its owners choose one, and everyone in it reads it, owners as able to change it", async () => {
  const { owner, admin, member, base } = await noToneChosen();
  assert.deepEqual(await answer(owner, "GET", `${base}/home-tone`), { status: 200, body: { tone: "neutral", canChange: true } });
  assert.deepEqual(await answer(admin, "GET", `${base}/home-tone`), { status: 200, body: { tone: "neutral", canChange: false } });
  assert.deepEqual(await answer(member, "GET", `${base}/home-tone`), { status: 200, body: { tone: "neutral", canChange: false } });
});

test("the home's owners change its tone, and it's read back", async () => {
  const { owner, member, base, homeId } = await noToneChosen();
  assert.equal((await answer(owner, "GET", `${base}/home-tone`)).body.tone, "neutral", "from Neutral");
  assert.deepEqual(await answer(owner, "PATCH", `${base}/home-tone`, { tone: "very_playful" }), { status: 200, body: { tone: "very_playful" } });
  assert.deepEqual(await answer(member, "GET", `${base}/home-tone`), { status: 200, body: { tone: "very_playful", canChange: false } });
  assert.deepEqual(await answer(owner, "PATCH", `${base}/home-tone`, { tone: "serious" }), { status: 200, body: { tone: "serious" } });
  assert.deepEqual((await knex("home_tones").where({ workspace_id: homeId })).map((row) => row.tone), ["serious"], "one row for the home");
});

test("an admin and a member are refused changing the home's tone, in words, and it stays as it was", async () => {
  const { owner, admin, member, base } = await toneChosen("serious");
  assert.deepEqual(await answer(admin, "PATCH", `${base}/home-tone`, { tone: "playful" }), { status: 403, body: OWNERS_ONLY });
  assert.deepEqual(await answer(member, "PATCH", `${base}/home-tone`, { tone: "playful" }), { status: 403, body: OWNERS_ONLY });
  assert.deepEqual(await answer(owner, "GET", `${base}/home-tone`), { status: 200, body: { tone: "serious", canChange: true } });
});

test("another home's owner is refused the home's tone as JSKIT refuses a home they aren't in", async () => {
  const { owner, base } = await toneChosen("serious");
  const stranger = await person();
  const outside = await answer(stranger, "GET", `${base}/home-tone`);
  const changing = await answer(stranger, "PATCH", `${base}/home-tone`, { tone: "playful" });
  // JSKIT's own refusal of a home the person isn't in, the same for any of a home's routes.
  const elsewhere = await answer(stranger, "GET", `${base}/bots`);
  assert.equal(outside.status, 404);
  assert.deepEqual(outside, elsewhere);
  assert.deepEqual(changing, elsewhere);
  assert.deepEqual(await answer(owner, "GET", `${base}/home-tone`), { status: 200, body: { tone: "serious", canChange: true } });
});

test("an unknown tone is refused, naming the five", async () => {
  const { owner, base } = await homeWithPeople();
  assert.deepEqual(await answer(owner, "PATCH", `${base}/home-tone`, { tone: "sarcastic" }), {
    status: 400,
    body: {
      error: "Choose one of the tones: Serious (serious), Serious but balanced (balanced), Neutral (neutral), Slightly playful (playful), Very playful (very_playful).",
      code: "homes_tone_invalid",
      params: { tones: ["serious", "balanced", "neutral", "playful", "very_playful"] }
    }
  });
});

test("the home's owners set a bot's own tone and set it back to the home's, and Team lists both", async () => {
  const { owner, base } = await toneChosen("playful");
  const added = await answer(owner, "POST", `${base}/bots/from-template`, { slug: LONGHAND });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const bot = `${base}/bots/${added.body.bot.id}`;
  const listed = async () => {
    const { bots } = (await answer(owner, "GET", `${base}/bots`)).body;
    const found = bots.find((entry) => entry.id === added.body.bot.id);
    return { tone: found.tone, toneEffective: found.toneEffective };
  };
  assert.deepEqual(await listed(), { tone: null, toneEffective: "playful" }, "a new bot follows the home's");
  const set = await answer(owner, "PATCH", bot, { tone: "serious" });
  assert.deepEqual([set.status, set.body.bot.tone, set.body.bot.toneEffective], [200, "serious", "serious"]);
  assert.deepEqual(await listed(), { tone: "serious", toneEffective: "serious" });
  await answer(owner, "PATCH", `${base}/home-tone`, { tone: "very_playful" });
  assert.deepEqual(await listed(), { tone: "serious", toneEffective: "serious" }, "its own wins over the home's");
  const back = await answer(owner, "PATCH", bot, { tone: "home" });
  assert.deepEqual([back.status, back.body.bot.tone, back.body.bot.toneEffective], [200, null, "very_playful"]);
  assert.equal((await knex("bots").where({ id: added.body.bot.id }).first()).tone, null);
});

test("an admin who made a bot, and a member, are refused changing its tone, and an unknown tone is refused", async () => {
  const { owner, admin, member, base } = await homeWithPeople();
  const made = await answer(admin, "POST", `${base}/bots/from-template`, { slug: LONGHAND });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const bot = `${base}/bots/${made.body.bot.id}`;
  const refusal = { error: `Only the home's owners can change ${made.body.bot.name}'s tone.`, code: "bots_tone_forbidden", params: {} };
  assert.deepEqual(await answer(admin, "PATCH", bot, { tone: "playful" }), { status: 403, body: refusal });
  assert.deepEqual(await answer(member, "PATCH", bot, { tone: "playful" }), { status: 403, body: refusal });
  assert.deepEqual(await answer(owner, "PATCH", bot, { tone: "sarcastic" }), {
    status: 400,
    body: {
      error: "Choose the home's tone (home) or one of the tones: Serious (serious), Serious but balanced (balanced), Neutral (neutral), Slightly playful (playful), Very playful (very_playful).",
      code: "bots_tone_invalid",
      params: { tones: ["home", "serious", "balanced", "neutral", "playful", "very_playful"] }
    }
  });
  assert.equal((await knex("bots").where({ id: made.body.bot.id }).first()).tone, null, "nothing changed");
});

test("an owner's welcome chat asks the home's tone after naming its bot, saves the answer and says chats inside apps stay calm", async () => {
  const owner = await person();
  const base = `/api/w/${owner.home}`;
  const welcome = await answer(owner, "POST", `${base}/chats/welcome`);
  assert.equal(welcome.status, 200, JSON.stringify(welcome.body));
  const chat = `${base}/chats/${welcome.body.chat.id}`;
  const step = async (name) => {
    const moved = await answer(owner, "POST", `${chat}/onboarding/advance`, { step: name });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    return moved.body;
  };
  await step("start");
  const named = await answer(owner, "POST", `${chat}/onboarding/name`, { name: "Mercbot" });
  assert.equal(named.status, 200, JSON.stringify(named.body));
  await step("confirm");
  const renamed = await step("rename");
  const card = renamed.messages.find((message) => message.kind === "choice");
  assert.deepEqual(
    [renamed.chat.onboardingStep, card.body.purpose, card.body.question, card.body.options, card.body.subline],
    [
      "home-tone",
      "home-tone",
      "How should the bots in this home sound in chats?",
      ["Serious", "Serious but balanced", "Neutral", "Slightly playful", "Very playful"],
      "Neutral if you're not sure. You can change it, and each bot's own, any time."
    ]
  );
  const answered = await answer(owner, "POST", `${chat}/choices/${card.id}`, { selected: ["Very playful"] });
  assert.equal(answered.status, 200, JSON.stringify(answered.body));
  assert.equal(answered.body.chat.onboardingStep, "tone-set");
  assert.deepEqual(await answer(owner, "GET", `${base}/home-tone`), { status: 200, body: { tone: "very_playful", canChange: true } });
  const said = await step("tone-set");
  assert.equal(said.messages[0].body.text, "Very playful it is. Chats inside apps stay calm: never more playful than Neutral.");
  assert.deepEqual([said.messages[1].body.purpose, said.chat.onboardingStep], ["home-for", "home-for"], "then what the home is for");
});
