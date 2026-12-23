import assert from "node:assert/strict";
import test from "node:test";
import { queriesDuring, statementsDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { startIntegrations } from "../support/ownedHandles.mjs";
import { serviceDoubles } from "../support/botDoubles.mjs";
import { memberOptions, startBotParts } from "../support/botRecords.mjs";
import { botIn, separateHome } from "../support/homes.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { createBotsService } from "../../packages/bots/src/server/botsService.js";
import { appCard } from "../../packages/bots/src/server/botActions.js";
import { buildCardTools } from "../../packages/bots/src/server/cardTools.js";
import { connectedKeys } from "../../packages/bots/src/server/connectedApps.js";
import { buildSkillTools } from "../../packages/bots/src/server/skillTools.js";
import { accessOf } from "../support/appKey.mjs";

// What the bots and Connect apps read of a home's apps and accounts and a person's skills (D-31, D-111), against the
// disposable test database: an app's name and card come from the catalogue, a tool asks only for the connected
// accounts of its own apps, a turn names who connected each account, a turn and the "/" picker list skills without
// their instructions, and a person without a display name is named the same way wherever others see them. The
// coming-soon apps people want are counted over everyone's wishes.

const CATALOGUE = Object.freeze([
  { id: "gmail", name: "Gmail", logo: "gmail", color: "#EA4335", icon: "mail", oauth: { provider: "google" } },
  { id: "outlook", name: "Outlook", logo: "outlook", color: "#0078D4", icon: "mail", oauth: { provider: "microsoft" } },
  { id: "google-calendar", name: "Google Calendar", logo: "googlecalendar", color: "#4285F4", icon: "calendar", oauth: { provider: "google" } },
  { id: "todoist", name: "Todoist", soon: true }
]);
// The sign-ins: an account signed in as old-access@example.com was given less than its app now asks for (D-42), and
// each account's key names it. No provider is called.
const CONNECTIONS = Object.freeze({
  lacksAccess: (row) => row.label === "old-access@example.com",
  keyKindOf: () => null,
  // No GitHub app here: commands sign in to nothing (commandTools.js), and Connect apps shows no GitHub app.
  github: { shown: () => null, ready: () => false },
  accessToken: async (accountId) => accessOf(`key-${accountId}`)
});

/** The integrations service with the catalogue above, on the test's Knex. */
async function connectApps(knex, context) {
  return (await startIntegrations(knex, context, { catalogue: CATALOGUE, connections: CONNECTIONS })).integrations;
}

/**
 * The test database's first person (Pat) and a person of the test's own, Lee, with no display name, in a home of the
 * test's own (`homeId`) that Pat owns and Lee is a member of; the home with its accounts, Lee, and anything else the
 * test names in `cleanup` are removed when it ends.
 */
async function setup(context) {
  const knex = await connectTestDatabase();
  const pat = String((await knex("users").orderBy("id").first()).id);
  const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const [lee] = await knex("users").insert({
    auth_provider: "test", auth_provider_user_sid: `lee-${stamp}`, email: `lee-${stamp}@example.com`, username: `lee${stamp.replace("-", "")}`, display_name: ""
  }).returning("id");
  const homeId = await separateHome(knex, pat, [lee.id]);
  const cleanup = [];
  context.after(async () => {
    for (const work of cleanup.reverse()) await work();
    await knex("workspaces").where({ id: homeId }).del();
    await knex("plugin_accounts").where({ user_id: lee.id }).del();
    await knex("users").where({ id: lee.id }).del();
    await knex.destroy();
  });
  return { knex, pat, lee: String(lee.id), leeName: `lee-${stamp}`, homeId, cleanup };
}

/** `rows` as accounts `user_id` added in `homeId`, in order; their ids. */
async function addAccounts(knex, homeId, userId, rows) {
  const added = await knex("plugin_accounts").insert(rows.map((row) => ({ user_id: userId, workspace_id: homeId, name: "", ...row }))).returning("id");
  return added.map((row) => String(row.id));
}

test("a bot's tool asks only for the connected accounts of its own apps", async (context) => {
  const { knex, lee, homeId } = await setup(context);
  const as = memberOptions({ userId: lee, homeId });
  const ids = await addAccounts(knex, homeId, lee, [
    { plugin_id: "gmail", status: "connected", label: "lee@example.com" },
    { plugin_id: "gmail", status: "needs-auth" },
    { plugin_id: "google-calendar", status: "connected", label: "lee@example.com" },
    { plugin_id: "outlook", status: "connected", label: "lee@work.example" }
  ]);
  const real = await connectApps(knex, context);
  const read = [];
  const integrations = {
    ...real,
    async reachableAccounts(...args) {
      const rows = await real.reachableAccounts(...args);
      read.push(...rows.map((row) => row.id));
      return rows;
    }
  };

  const keys = await connectedKeys({ integrations, call: as }, ["gmail", "outlook"], "mail");
  assert.deepEqual(keys.map((key) => [key.app, key.address, key.key.token]), [["Gmail", "lee@example.com", `key-${ids[0]}`], ["Outlook", "lee@work.example", `key-${ids[3]}`]]);
  assert.deepEqual(read, [ids[0], ids[3]], "not the Gmail account waiting for sign-in, nor the calendar's");

  // Switched off for Gmail, its account is still told apart from an app that isn't connected.
  read.length = 0;
  const switchedOff = {
    message: "This action is switched off for Gmail in this home's Connect accounts, so it wasn't run; don't do it there, nor on its " +
      "website. Say so plainly in one line, and that an owner or admin of the home can switch it on in Connect accounts (the app's " +
      "Tools). Don't blame the account and don't ask which account."
  };
  await assert.rejects(connectedKeys({ integrations, skip: ["gmail"], call: as }, ["gmail"], "mail"), switchedOff);
  await assert.rejects(connectedKeys({ integrations, skip: ["gmail"], call: as }, ["gmail", "outlook"], "mail", "lee@example.com"), switchedOff);
  assert.deepEqual([...new Set(read)], [ids[0], ids[3]]);
});

test("an app's card and the connect card read the catalogue, and at most the home's connected accounts of that app", async (context) => {
  const { knex, lee, homeId } = await setup(context);
  const as = memberOptions({ userId: lee, homeId });
  const [gmail] = await addAccounts(knex, homeId, lee, [{ plugin_id: "gmail", status: "connected", label: "old-access@example.com" }]);
  const integrations = await connectApps(knex, context);

  let card = null;
  assert.equal(await queriesDuring(knex, async () => { card = appCard(integrations, "google-calendar"); }), 0, "an app's card reads no table");
  assert.deepEqual([card.id, card.name, card.logo, card.color, card.icon], ["google-calendar", "Google Calendar", "googlecalendar", "#4285F4", "calendar"]);
  assert.deepEqual(appCard(integrations, "nothing-like-it"), { id: "nothing-like-it" });

  /** One reply's connect card, and the reads it sends. */
  async function suggest(app, task) {
    const after = [];
    const { suggestConnect } = buildCardTools({ integrations, notebook: null, after, call: as });
    let result = null;
    const reads = await statementsDuring(knex, async () => { result = await suggestConnect.execute({ app, task }); }, /^\s*(select|with)\b/iu);
    return { result, card: after[0], reads };
  }

  // A connected Gmail that was given less than Gmail now asks for still gets its card, to sign in again (D-42).
  let shown = await suggest("gmail", "read your mail");
  assert.equal(shown.result.status, "card shown");
  assert.deepEqual([shown.card.body.app, shown.card.body.button, shown.card.body.plugin.logo], ["Gmail", "Connect", "gmail"]);
  // The home's connected Gmail accounts and nothing else, in one statement: the read names no hidden field (their home
  // column, which JSKIT would read in a second statement).
  const sql = shown.reads.map((read) => read.sql);
  assert.equal(sql.length, 1, `the accounts alone:\n${sql.join("\n")}`);
  assert.ok(sql.every((text) => /"plugin_accounts"/u.test(text)), `only the home's Gmail accounts are read:\n${sql.join("\n")}`);
  assert.match(sql[0], /"plugin_id" = .*"status" = /u);

  await knex("plugin_accounts").where({ id: gmail }).update({ label: "lee@example.com" });
  shown = await suggest("Gmail", "read your mail");
  assert.equal(shown.result.error, "Gmail is already connected; use its tools.");
  assert.equal(shown.card, undefined);

  // Named by part of its name, and one Mercbot can't sign in to yet.
  shown = await suggest("calendar", "add lunch");
  assert.deepEqual([shown.card.body.app, shown.card.body.button], ["Google Calendar", "Connect"]);
  shown = await suggest("Todoist", "add buy milk");
  assert.deepEqual([shown.result.status, shown.card.body.button, shown.card.body.soon], ["card shown, not connectable yet", "Ask for it", true]);
  shown = await suggest("Basecamp", "list my projects");
  assert.equal(shown.result.error, "Basecamp isn't one of the apps Mercbot connects to; use its website in your browser if it has one.");
  assert.equal(shown.reads.length, 0, "an app that isn't in the catalogue reads nothing");
});

/**
 * Pat's bot, with the bots service on the integrations service above, whose replies keep the state note they were given
 * (`turn.state`); `turn.listed` counts reads of the whole Connect apps list.
 */
async function patsBot(context) {
  const shared = await setup(context);
  const { knex, pat, homeId } = shared;
  const bot = await botIn(knex, homeId, pat, { name: `Reads ${Date.now()}` });
  const real = await connectApps(knex, context);
  const turn = { state: "", listed: 0 };
  const integrations = { ...real, list: async (...args) => ((turn.listed += 1), real.list(...args)) };
  const bots = createBotsService(serviceDoubles({
    knex, ...await startBotParts(knex, context), integrations, approvals: { decide: async () => "allow" },
    reply: async (_bot, _history, _tools, note) => {
      turn.state = note;
      return { text: "OK.", transcript: [] };
    }
  }));
  const as = memberOptions({ userId: pat, homeId: bot.workspace_id });
  /**
   * One message from Pat in a chat with the bot (their direct chat, unless `chatId` names another) and the bot's reply;
   * the reply's statements that match `matching`.
   */
  async function replyTo(text, matching = /^$/u, chatId = bot.conversation_id) {
    const sent = await bots.chat.sendMessage(chatId, { text }, as);
    return statementsDuring(knex, () => bots.chat.reply(chatId, { afterMessageId: sent.messages[0].id }, undefined, as), matching);
  }
  return { ...shared, bot, bots, as, turn, replyTo, integrations };
}

test("a turn names the home's connected accounts and who connected each, without reading the Connect accounts list", async (context) => {
  const { knex, pat, lee, leeName, homeId, turn, replyTo } = await patsBot(context);
  await addAccounts(knex, homeId, pat, [
    { plugin_id: "gmail", status: "connected", label: "reads-inbox@example.com" },
    { plugin_id: "google-calendar", status: "needs-auth" }
  ]);
  await addAccounts(knex, homeId, lee, [{ plugin_id: "gmail", status: "connected", label: "lee@example.com" }]);

  await replyTo("What can you do?");
  assert.equal(turn.listed, 0, "a turn never reads the whole Connect accounts list");
  // Pat's turn: Pat's mailbox is theirs, Lee's is the home's too, named by who connected it (D-111).
  assert.match(turn.state, new RegExp(`connected accounts, which you use for the person you're working for: Gmail: 2 accounts, reads-inbox@example\\.com \\(connected by them\\); lee@example\\.com \\(the home's, connected by ${leeName}\\)`, "u"));
  assert.match(turn.state, /waiting for sign-in in Connect accounts: [^\n]*Google Calendar/u);
});

/**
 * Pat's bot (patsBot) and Pat's 35 skills, each with long instructions, made in order (Skill 01 to Skill 35), and Pat's
 * chats with the bot: a Public one (`kitchen`), a Private one of theirs alone (`alone`) and a Private one with Lee
 * (`withLee`). A person's own skills are used only in a Private chat whose only member is them (D15, O24): their direct
 * chat with a bot, which is Private, or a room of theirs alone; never in a Public chat.
 */
async function skillsOfPat(context) {
  const fixture = await patsBot(context);
  const { knex, pat, lee, homeId, cleanup, bot, bots, as } = fixture;
  // A person's skills are theirs in a home (D14).
  const skills = await knex("user_skills").insert(Array.from({ length: 35 }, (_, index) => ({
    workspace_id: homeId,
    user_id: pat,
    name: `Skill ${String(index + 1).padStart(2, "0")}`,
    description: `Does job ${index + 1}`,
    instructions: "A long set of steps. ".repeat(500)
  }))).returning("id");
  cleanup.push(() => knex("user_skills").whereIn("id", skills.map((row) => row.id)).del());
  const { id: kitchen } = await seedChat(knex, { homeId, title: "Kitchen", people: [pat], bots: [bot.id] });
  const { id: alone } = await seedChat(knex, { homeId, kind: "private", title: "Just me", people: [pat], bots: [bot.id] });
  const { id: withLee } = await seedChat(knex, { homeId, kind: "private", title: "Pat and Lee", people: [pat, lee], bots: [bot.id] });
  /** The names the "/" picker offers in `chatId` for `q`, at most `limit`. */
  const offeredIn = async (chatId, q = "", limit) => (await bots.skillsFor(chatId, { q, limit }, as)).skills.map((skill) => skill.name);
  /** The person's own skills among those the picker offers in `chatId` for `q`. */
  const ownIn = async (chatId, q = "Skill") => (await bots.skillsFor(chatId, { q }, as)).skills.filter((skill) => skill.own).map((skill) => skill.name);
  return { ...fixture, skills, kitchen, alone, withLee, offeredIn, ownIn };
}

/** The statements among `statements` that read a skill's instructions. */
const instructionsRead = (statements) => statements.filter((statement) => /"instructions"|user_skills"?\.\*|select \*/iu.test(statement.sql));

/** What `work` answers, the reads of user_skills it made, and how many rows each of them reads, run again as a count. */
async function skillReads(knex, work) {
  let answer = null;
  const reads = await statementsDuring(knex, async () => { answer = await work(); }, /^\s*select\b[^]*user_skills/iu);
  const rows = await Promise.all(reads.map(async (read) => (await knex.raw(`select count(*)::int as n from (${read.sql.replace(/\$\d+/gu, "?")}) as found`, read.bindings)).rows[0].n));
  return { answer, rows, reads };
}

test("a turn in a Public chat lists none of the person's skills", async (context) => {
  const { kitchen, turn, replyTo } = await skillsOfPat(context);
  await replyTo("What can you do?", /^$/u, kitchen);
  assert.match(turn.state, /\n- The person's own skills \(use read_skill\): none\.\n/u);
});

test("a turn in the person's direct chat with the bot lists their skills", async (context) => {
  const { turn, replyTo } = await skillsOfPat(context);
  await replyTo("What can you do?");
  assert.match(turn.state, /The person's own skills \(use read_skill\): Skill 01 \(Does job 1\); /u);
});

test("a turn lists the person's first 30 skills, in the order they were made, in one read without their instructions", async (context) => {
  const { alone, turn, replyTo } = await skillsOfPat(context);
  const turnReads = await replyTo("What can you do?", /user_skills/u, alone);
  const names = Array.from({ length: 30 }, (_, index) => `Skill ${String(index + 1).padStart(2, "0")} (Does job ${index + 1})`);
  assert.match(turn.state, new RegExp(`The person's own skills \\(use read_skill\\): ${names.join("; ").replace(/[()]/gu, "\\$&")}\\.`, "u"));
  assert.doesNotMatch(turn.state, /Skill 31/u);
  assert.deepEqual(instructionsRead(turnReads), []);
  assert.equal(turnReads.length, 1);
});

test("the \"/\" picker offers the person's own skills only in a Private chat of theirs alone, five at a time", async (context) => {
  const { bot, kitchen, withLee, alone, ownIn } = await skillsOfPat(context);
  const five = ["Skill 01", "Skill 02", "Skill 03", "Skill 04", "Skill 05"];
  assert.deepEqual([await ownIn(kitchen), await ownIn(withLee), await ownIn(undefined), await ownIn(kitchen, "")], [[], [], [], []]);
  assert.deepEqual([await ownIn(bot.conversation_id), await ownIn(alone)], [five, five]);
});

test("the \"/\" picker offers Mercbot's own skills where it offers none of the person's", async (context) => {
  const { withLee, offeredIn } = await skillsOfPat(context);
  assert.deepEqual(await offeredIn(withLee, "job"), ["Job search"]);
});

test("the \"/\" picker finds a skill by the start of its name, past any first page", async (context) => {
  const { alone, offeredIn } = await skillsOfPat(context);
  assert.deepEqual(await offeredIn(alone, "35"), ["Skill 35"]);
  assert.deepEqual(await offeredIn(alone, "Skill 3"), ["Skill 30", "Skill 31", "Skill 32", "Skill 33", "Skill 34"]);
});

test("the \"/\" picker matches one or two letters anywhere in a name or description, the person's own first", async (context) => {
  const { alone, offeredIn } = await skillsOfPat(context);
  assert.deepEqual(await offeredIn(alone, "jo"), ["Skill 01", "Skill 02", "Skill 03", "Skill 04", "Skill 05"]);
});

test("the \"/\" picker matches more than two letters only at the start of a name", async (context) => {
  const { alone, offeredIn } = await skillsOfPat(context);
  assert.deepEqual(await offeredIn(alone, "job"), ["Job search"], "never the description");
  assert.deepEqual(await offeredIn(alone, "kill 0", 9), [], "never inside the name");
});

test("the \"/\" picker offers at most five skills, whatever it's asked for", async (context) => {
  const { alone, offeredIn } = await skillsOfPat(context);
  assert.deepEqual(await offeredIn(alone, "", 9), ["Skill 01", "Skill 02", "Skill 03", "Skill 04", "Skill 05"]);
});

test("the \"/\" picker reads a typed % as a letter, not a wildcard", async (context) => {
  const { alone, offeredIn } = await skillsOfPat(context);
  assert.deepEqual(await offeredIn(alone, "%"), []);
});

test("the \"/\" picker reads its five in one read, without their instructions", async (context) => {
  const { knex, bots, as, alone } = await skillsOfPat(context);
  const { answer, reads } = await skillReads(knex, () => bots.skillsFor(alone, { q: "Skill" }, as));
  assert.deepEqual(answer.skills.map((skill) => [skill.name, skill.own]), [["Skill 01", true], ["Skill 02", true], ["Skill 03", true], ["Skill 04", true], ["Skill 05", true]]);
  assert.equal(reads.length, 1);
  assert.deepEqual(instructionsRead(reads), []);
});

test("a message picking one of the person's skills in a Public chat keeps none", async (context) => {
  const { bots, as, kitchen, skills } = await skillsOfPat(context);
  const sent = await bots.chat.sendMessage(kitchen, { text: `Please <@skill:u-${skills[0].id}>` }, as);
  assert.deepEqual(sent.messages.at(-1).body.skills, []);
});

test("a message picking one of the person's skills in a Private chat of theirs alone keeps it, without reading its instructions", async (context) => {
  const { knex, bots, as, alone, skills } = await skillsOfPat(context);
  const picked = String(skills[2].id);
  const { answer, reads } = await skillReads(knex, () => bots.chat.sendMessage(alone, { text: `Please <@skill:u-${picked}>` }, as));
  assert.deepEqual(answer.messages.at(-1).body.skills, [{ id: `u-${picked}`, name: "Skill 03" }]);
  assert.deepEqual(instructionsRead(reads), []);
});

test("a bot reads, changes or deletes one of the person's skills by name reading that skill alone, however many they have", async (context) => {
  const { knex, pat, homeId, cleanup, integrations, as } = await patsBot(context);
  const made = await knex("user_skills").insert(Array.from({ length: 40 }, (_, index) => ({
    workspace_id: homeId, user_id: pat, name: `Chore ${index + 1}`, description: "", instructions: `Steps for chore ${index + 1}. `.repeat(400)
  }))).returning("id");
  cleanup.push(() => knex("user_skills").whereIn("id", made.map((row) => row.id)).del());
  const tools = buildSkillTools({
    bots: {}, integrations, botSkills: [{ name: "Template's own", instructions: "From the template." }], botId: "1", userId: pat,
    personInChat: false, attempt: async () => ({}), postLead: async () => {}, call: as
  });
  const rowsOf = (work) => skillReads(knex, work);
  const read = await rowsOf(() => tools.readSkill.execute({ acknowledgement: "Reading it.", name: "chore 40" }));
  assert.deepEqual([read.answer.name, read.answer.instructions.slice(0, 20)], ["Chore 40", "Steps for chore 40. "]);
  assert.deepEqual(read.rows, [1], "one read of the one skill");
  assert.deepEqual(await tools.readSkill.execute({ acknowledgement: "Reading it.", name: "Template's own" }), { name: "Template's own", instructions: "From the template." });
  assert.equal((await tools.readSkill.execute({ acknowledgement: "Reading it.", name: "Shopping" })).name, "Shopping", "Mercbot's own, with no read of theirs");
  assert.deepEqual(await tools.readSkill.execute({ acknowledgement: "Reading it.", name: "Chore 41" }), { error: "There's no skill called \"Chore 41\"." });
  const changed = await rowsOf(() => tools.saveSkill.execute({ name: "Chore 39", description: "Now weekly", instructions: "New steps.", replaces: "CHORE 39" }));
  assert.deepEqual([changed.answer.status, changed.rows[0]], ["changed", 1], "found by a read of the one skill");
  assert.deepEqual(await knex("user_skills").where({ id: made[38].id }).first("description", "instructions"), { description: "Now weekly", instructions: "New steps." });
  const deleted = await rowsOf(() => tools.deleteSkill.execute({ name: "chore 1" }));
  assert.deepEqual(deleted.answer, { status: "deleted", name: "Chore 1" });
  assert.deepEqual(deleted.reads.map((statement) => /lower\("?\w*"?\.?"?name"?\) = lower/u.test(statement.sql)), [true], "found by the name in the one read");
  assert.equal(await knex("user_skills").where({ id: made[0].id }).first(), undefined);
});

test("a message picking one of the person's skills reads that skill alone, at 2 skills as at 200", async (context) => {
  const { knex, pat, homeId, cleanup, bots, as } = await patsBot(context);
  const { id: alone } = await seedChat(knex, { homeId, kind: "private", title: "Just me", people: [pat] });
  const made = [];
  cleanup.push(() => knex("user_skills").whereIn("id", made).del());
  const add = async (from, to) => {
    const rows = await knex("user_skills").insert(Array.from({ length: to - from }, (_, index) => ({
      workspace_id: homeId, user_id: pat, name: `Errand ${from + index + 1}`, description: "", instructions: "Steps."
    }))).returning("id");
    made.push(...rows.map((row) => row.id));
  };
  /** The rows each read of user_skills sending a message picking the second skill read, and the skills it kept. */
  const picking = async () => {
    const { answer, rows } = await skillReads(knex, () => bots.chat.sendMessage(alone, { text: `Please <@skill:u-${made[1]}>` }, as));
    return { rows, skills: answer.messages.at(-1).body.skills };
  };
  await add(0, 2);
  const few = await picking();
  await add(2, 200);
  const many = await picking();
  assert.deepEqual(few, { rows: [1], skills: [{ id: `u-${made[1]}`, name: "Errand 2" }] });
  assert.deepEqual(many, few, `with 2 skills it read ${JSON.stringify(few.rows)} rows, with 200 ${JSON.stringify(many.rows)}`);
});

test("a person without a display name is named by their email's first part wherever others see them", async (context) => {
  const { knex, pat, lee, leeName, homeId } = await setup(context);
  await knex("workspace_memberships").where({ workspace_id: homeId, user_id: lee }).update({ role_sid: "admin" });
  const bot = await botIn(knex, homeId, pat, { name: `Names ${Date.now()}` });
  const integrations = await connectApps(knex, context);
  const asPat = memberOptions({ userId: pat, homeId });
  const asLee = memberOptions({ userId: lee, homeId, role: "admin", permissions: ["workspace.settings.update"] });

  // Connect apps: "Added by <name>" (D-111), in the list and for the one account a sign-in waits on.
  const { accountId } = await integrations.addAccount("gmail", "family", asLee);
  const listed = (await integrations.list(asPat)).plugins.find((plugin) => plugin.id === "gmail").accounts.find((account) => account.id === accountId);
  assert.deepEqual([listed.addedBy, listed.addedByYou, listed.canChange], [leeName, false, false], "a member sees who added it, and can't change it");
  const byLee = (await integrations.list(asLee)).plugins.find((plugin) => plugin.id === "gmail").accounts.find((account) => account.id === accountId);
  assert.deepEqual([byLee.addedByYou, byLee.canChange], [true, true]);
  assert.deepEqual((await integrations.accountStatus(accountId, asPat)).account, listed, "one account reads as the list shows it");
  // Another home of Pat's (this file's database copy is its own, so it goes with it).
  const patsOtherHome = await separateHome(knex, pat);
  await assert.rejects(integrations.accountStatus(accountId, memberOptions({ userId: pat, homeId: patsOtherHome })), /That account isn't in this home: it may have been removed, perhaps in another tab\./u, "another home doesn't reach it");
  await knex("workspaces").where({ id: patsOtherHome }).del();
  await assert.rejects(integrations.accountStatus("not-an-id", asPat), /That account isn't in this home: it may have been removed, perhaps in another tab\./u);

  // A chat of theirs (D-112): Pat sees Lee by that name among its people.
  const { id: chatId } = await seedChat(knex, { homeId, title: "Bins", people: [pat, lee], bots: [bot.id] });
  const parts = await startBotParts(knex, context);
  const bots = createBotsService(serviceDoubles({ knex, ...parts, integrations, approvals: { decide: async () => "allow" }, reply: async () => ({ text: "OK.", transcript: [] }) }));
  const { chat } = await bots.chats.get(chatId, asPat);
  assert.equal(chat.people.find((person) => String(person.userId) === String(lee))?.name, leeName);
});

test("the coming-soon apps people want are counted over everyone's wishes, most wanted first, then by name", async (context) => {
  const { knex, pat, lee, homeId, cleanup } = await setup(context);
  const colleague = String((await knex("users").whereNotIn("id", [pat, lee]).orderBy("id").first()).id);
  const catalogue = [
    { id: "gmail", name: "Gmail" },
    { id: "trello", name: "Trello", soon: true },
    { id: "asana", name: "Asana", soon: true },
    { id: "notion", name: "Notion", soon: true },
    { id: "todoist", name: "Todoist", soon: true }
  ];
  const { integrations } = await startIntegrations(knex, context, { catalogue, connections: CONNECTIONS });
  cleanup.push(() => knex("app_interest").whereIn("user_id", [pat, lee, colleague]).del());
  // Each wish is made as Connect apps makes it, by adding a coming-soon app (D-33).
  const wishes = [[lee, ["trello", "asana", "notion"]], [pat, ["trello", "notion"]], [colleague, ["asana", "notion"]]];
  for (const [person, apps] of wishes) {
    for (const app of apps) await integrations.install(app, memberOptions({ userId: person, homeId }));
  }
  // A wish for an app the catalogue no longer has isn't listed.
  await knex("app_interest").insert({ user_id: lee, plugin_id: "retired-app" });

  // Anyone's call counts everyone's wishes: whoever shows the list decides who sees it.
  assert.deepEqual(await integrations.comingSoonWanted(requestContextOptions({ user: { id: lee } })), [
    { id: "notion", name: "Notion", people: 3 },
    { id: "asana", name: "Asana", people: 2 },
    { id: "trello", name: "Trello", people: 2 }
  ]);
  // Connect apps shows each person only their own wish, never how many people want an app.
  const listed = (await integrations.list(memberOptions({ userId: pat, homeId }))).plugins;
  assert.deepEqual(listed.filter((plugin) => plugin.soon).map((plugin) => [plugin.id, plugin.wanted, "wantedBy" in plugin]), [
    ["trello", true, false],
    ["asana", false, false],
    ["notion", true, false],
    ["todoist", false, false]
  ]);
});
