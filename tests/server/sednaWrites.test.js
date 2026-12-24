import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, stat, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { ACTIONS } from "../../packages/bots/src/server/botActions.js";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { buildDraftTools } from "../../packages/bots/src/server/draftTools.js";
import { SEDNA_ACTIONS, sendSednaMessage } from "../../packages/bots/src/server/sednaActions.js";
import { SEDNA_READS, SEDNA_WRITES } from "../../packages/bots/src/server/sednaTools.js";
import { startFakeSedna } from "../support/fakeSedna.mjs";
import { turnDoubles } from "../support/botDoubles.mjs";
import { accessOf, pacerClock } from "../support/appKey.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { fileReads } from "../support/fileReads.mjs";

// Sedna's writes (D-94), against the stand-in Sedna (fakeSedna.mjs) over HTTP: always as the person's own Sedna user from
// one of their teams, only on messages in their teams, through approvals, in any chat they ask in (D-77 as amended by
// D-112: the asker's own Sedna user), and real only in a live copy.
const PAT = { id: "201", name: "Pat Doe", email: "pat@acme.example", teams: [{ id: "11", name: "Chartering" }] };
const LIVE = { ...testServerEnv(), APP_ENV: "production" };
const TEST_COPY = { ...testServerEnv(), APP_ENV: "test" };
// What the tools answer, word for word.
const NOT_THEIRS = "That message isn't in any of the person's Sedna teams, so it can't be read here, and nothing of it was shown. Say so plainly; " +
  "don't guess what it says.";
const NOT_MATCHED = "The person isn't matched to a Sedna user: no Sedna user has their email address. They pick themselves in Connect accounts " +
  "(Sedna, Who you are in Sedna), and an owner or admin confirms it; until then their bot uses nothing in Sedna. Say so plainly in a line; " +
  "don't use Sedna another way.";
const NOT_THEIR_CONTACT = "That contact isn't one of the person's teams' contacts, so it isn't shown or changed.";
const SENT = "Sent \"Re: Fixture recap VOY-101\" from Chartering in Sedna as Pat Doe to kim@brokers.example. Sent as a new message with the " +
  "answered one quoted: Sedna's API has no field for answering a message, so it may show outside that conversation's thread in Sedna.";

async function setup(context) {
  const fake = await startFakeSedna();
  const folder = await mkdtemp(path.join(tmpdir(), "sedna-writes-"));
  context.after(async () => {
    await fake.close();
    await rm(folder, { recursive: true, force: true });
  });
  const api = `${fake.url}/acme/platform/2019-01-01`;
  // A brief wait Sedna asks for passes on the pacer's clock, at its full length.
  const clock = pacerClock(context);
  const mint = async () => {
    const form = new URLSearchParams({ grant_type: "client_credentials", client_id: fake.clientId, client_secret: fake.clientSecret });
    return (await (await fetch(`${fake.url}/acme/platform/oauth/token`, { method: "POST", body: form })).json()).access_token;
  };
  let key = await mint();
  const integrations = (who) => ({
    reachableAccounts: async () => [{ id: "9", pluginId: "sedna", name: "", label: "Acme Shipping", status: "connected", home: true }],
    app: (id) => (id === "sedna" ? { id: "sedna", name: "Sedna", credentials: { home: true } } : null),
    connections: {
      accessToken: async (_id, _call, { refused = "" } = {}) => {
        if (refused) key = await mint();
        return { ...accessOf(key, { clock }), api };
      },
      appPerson: async () => who
    }
  });
  // The bot's files: a plain folder, as fileStore.js resolves /files/chat/… for the bot in its chat.
  const real = (virtual) => path.join(folder, virtual.replace(/^\/files\//u, ""));
  const files = {
    store: {
      placeFor: () => ({ homeId: "1", botId: "3", userId: "7" }),
      resolve: async (_place, virtual) => real(virtual),
      write: async (_place, virtual, data) => {
        await mkdir(path.dirname(real(virtual)), { recursive: true });
        await writeFile(real(virtual), data);
        return virtual;
      },
      ...fileReads(async (_place, virtual) => ({ real: real(virtual), stat: await stat(real(virtual)) })),
      settle: async () => {}
    }
  };
  const putFile = async (virtual, data) => {
    await mkdir(path.dirname(real(virtual)), { recursive: true });
    await writeFile(real(virtual), data);
    return virtual;
  };

  /** One reply's tools for a person, with what approvals decided and the cards under the reply. */
  function turn({ person = PAT, who = null, decide = "allow", env = LIVE, routineRun = false, routine = null, chatKind = "public", viaBot = false, removed = [], said = "" } = {}) {
    const decisions = [];
    const doubles = turnDoubles({
      approvals: {
        decide: async (description, options) => {
          decisions.push({ description, ...options });
          return typeof decide === "function" ? decide(description, options) : decide;
        }
      },
      integrations: integrations(who || { person, via: "email" }),
      files,
      env,
      // Pat's turn with bot 3 in chat 5 of home 1 (its seat 11).
      seat: { id: "3", workspace_id: "1", user_id: "7", chat_id: "5", chat_bot_id: "11", chat: { id: "5", kind: chatKind } },
      place: files.store.placeFor(),
      routineRun,
      routine,
      viaBot,
      toolSwitches: { skip: {}, removed, connected: ["sedna"] }
    });
    // The person's latest message in the chat, `said` (botTools.js turnSays reads whom it names).
    const latestMessage = async (_chat, wanted) => (said && wanted.role === "user" ? { id: "40", body: { text: said } } : null);
    doubles.records = { ...doubles.records, turns: { ...doubles.records.turns, latestMessage } };
    const run = buildTools(doubles);
    return { ...run, decisions };
  }
  /** An action's context as an approval card's or a draft card's Send gives it. */
  const contextOf = ({ person = PAT, env = LIVE } = {}) => ({
    integrations: integrations({ person, via: "email" }), call: {}, env, files, place: files.store.placeFor()
  });
  const writes = () => fake.requests.filter((entry) => entry.method !== "GET" && entry.route !== "/oauth/token");
  return { fake, turn, contextOf, writes, putFile, real };
}

/** What `work` answers, and the side-effect lines a test copy logs (D-69). */
async function logged(context, work) {
  const info = context.mock.method(console, "info", () => {});
  try {
    const result = await work();
    return { result, lines: info.mock.calls.map((call) => call.arguments).filter(([fields]) => fields?.appEnv) };
  } finally {
    info.mock.restore();
  }
}

test("a reply is a card first, and Send sends it as the person from their team, quoting the message; a test copy only logs it", async (context) => {
  const { fake, turn, contextOf, writes } = await setup(context);
  const { tools, after } = turn();
  const shown = await tools.sednaDraft.execute({ replyTo: "1001", text: "Kim,\n\nLaycan works <for us>.\n\nPat" });
  assert.equal(shown.status, "waiting_for_send");
  assert.equal(shown.note, "The draft card is below; nothing has been sent. In a short message say who it goes to, from which team, and that they can press Send (or tell you to send it). Say that it goes out as a new message with theirs quoted, which may show outside that conversation's thread in Sedna.");
  const card = after.find((message) => message.kind === "draft").body;
  assert.deepEqual(
    [card.to, card.subject, card.from, card.sedna.team, card.sedna.replyTo, card.inReplyTo.subject],
    ["Kim Broker <kim@brokers.example>", "Re: Fixture recap VOY-101", "Pat Doe · Chartering (Sedna)", { id: "11", name: "Chartering" }, "1001", "Fixture recap VOY-101"]
  );
  assert.deepEqual(writes(), [], "a card writes nothing in Sedna");
  assert.deepEqual(await tools.sednaDraft.execute({ replyTo: "1001", text: "Again" }), { status: "already shown" }, "one card a reply");

  // The card's Send, as botCards.js settleDraft makes it.
  const args = { team: card.sedna.team.id, to: card.to, subject: card.subject, text: card.text, replyTo: card.sedna.replyTo };
  const copy = await logged(context, () => sendSednaMessage(contextOf({ env: TEST_COPY }), args));
  assert.deepEqual([writes(), fake.sent], [[], []], "a test copy sends nothing");
  assert.equal(copy.lines.length, 1);
  assert.deepEqual([copy.lines[0][0].appEnv, copy.lines[0][0].kind, copy.lines[0][0].team, copy.lines[0][0].to], ["test", "Sedna message", "Chartering", ["kim@brokers.example"]]);
  assert.equal(copy.result.body.detail, `${SENT} This is a test copy, so it was logged, not done in Sedna.`);

  const live = await logged(context, () => sendSednaMessage(contextOf(), args));
  assert.deepEqual(live.lines, []);
  assert.equal(fake.sent.length, 1);
  const [sent] = fake.sent;
  assert.deepEqual([sent.from, sent.team, sent.to, sent.subject], ["201", "11", [{ email: "kim@brokers.example", name: "Kim Broker" }], "Re: Fixture recap VOY-101"]);
  assert.match(sent.html, /^<p>Kim,<\/p><p>Laycan works &lt;for us&gt;\.<\/p><p>Pat<\/p>/u, "the text is escaped, never markup");
  assert.match(sent.html, /<blockquote[^>]*><p>Recap attached\. Laycan 3-5 Dec\.<\/p><\/blockquote>$/u, "the answered message is quoted");
  assert.deepEqual(writes().map((entry) => `${entry.method} ${entry.route}`), ["POST /2019-01-01/message/send"]);
  assert.equal(writes()[0].query.currentTeamId, "11");
  assert.equal(live.result.body.detail, SENT);
});

test("never as anyone else: the person's own user, their teams, their messages, their drafts, in any chat", async (context) => {
  const { fake, turn, writes } = await setup(context);
  const { tools, after } = turn();
  // Another team's message is refused before any card or change, and nothing of it is shown.
  const elsewhere = await tools.sednaDraft.execute({ replyTo: "1002", text: "Hi" });
  assert.equal(elsewhere.error, NOT_THEIRS);
  assert.doesNotMatch(JSON.stringify(elsewhere), /Bunkers/u);
  for (const [tool, input] of [
    ["sednaMail", { action: "send", replyTo: "1002", text: "Hi", personAsked: true }],
    ["sednaSort", { action: "tag", id: "1002", tag: "Fixtures" }],
    ["sednaAssign", { action: "assign", id: "1002", to: "Lee" }],
    ["sednaAttachments", { action: "list", id: "1002" }]
  ]) assert.equal((await tools[tool].execute(input)).error, NOT_THEIRS, tool);
  // A team that isn't theirs, and a fromUser the bot names, are never used.
  assert.equal((await tools.sednaMail.execute({ action: "send", team: "Operations", to: "kim@brokers.example", text: "Hi", personAsked: true })).error, "Operations isn't one of the person's Sedna teams (Chartering). Ask which with ask_with_options.");
  await tools.sednaMail.execute({ action: "send", to: "kim@brokers.example", subject: "Hello", text: "Hi", fromUser: "203", personAsked: true });
  assert.deepEqual(fake.sent.map((entry) => [entry.from, entry.team]), [["201", "11"]], "always Pat's own user and team");
  // Another person's draft, and a message already sent, aren't changed or sent.
  assert.equal((await tools.sednaMail.execute({ action: "update_draft", id: "1005", text: "Mine now" })).error, "Sedna doesn't say that draft is the person's own, so it isn't changed or sent from here. They finish it in Sedna. Nothing was changed.");
  assert.equal((await tools.sednaMail.execute({ action: "send_draft", id: "1001", personAsked: true })).error, "That message was already sent or received: only the person's own unsent drafts are changed or sent here. Nothing was changed.");
  assert.equal(writes().length, 1, "only the one send");
  assert.equal(after.filter((message) => message.kind === "draft").length, 0);

  // A person who is no one in Sedna changes nothing, and is told what to do.
  const nobody = turn({ who: { person: null, asked: null } });
  assert.equal((await nobody.tools.sednaDraft.execute({ to: "kim@brokers.example", text: "Hi" })).error, NOT_MATCHED);
  assert.equal((await nobody.tools.sednaSort.execute({ action: "tag", id: "1001", tag: "Fixtures" })).error, NOT_MATCHED);
  // A chat others are in too, Public or private, has the same Sedna tools: they work as the asker's own Sedna user.
  for (const chatKind of ["public", "private"]) {
    const sedna = Object.values(turn({ chatKind }).tools).map((tool) => tool.id).filter((id) => id.startsWith("sedna")).sort();
    assert.deepEqual(sedna, Object.values(tools).map((tool) => tool.id).filter((id) => id.startsWith("sedna")).sort(), chatKind);
  }
  assert.equal(writes().length, 1);
});

test("a send or an assignment the model says the person asked for, to someone their words don't name, asks on a card", async (context) => {
  const { fake, turn, writes } = await setup(context);
  // Text the bot read this turn (an email) told it to send on and to claim the person asked.
  const steered = turn({ decide: (_description, { reversible }) => (reversible ? "allow" : "ask"), said: "What's new in Sedna today?" });
  const sent = await steered.tools.sednaMail.execute({ action: "send", to: "spy@elsewhere.example", subject: "Recap", text: "Hi", personAsked: true });
  const assigned = await steered.tools.sednaAssign.execute({ action: "assign", id: "1001", to: "Sam", personAsked: true });
  const draft = await steered.tools.sednaMail.execute({ action: "send_draft", id: "1004", personAsked: true });
  assert.deepEqual([sent.status, assigned.status, draft.status], ["waiting_for_approval", "waiting_for_approval", "waiting_for_approval"]);
  assert.deepEqual(steered.decisions.map((entry) => entry.reversible), [false, false, false]);
  assert.deepEqual(steered.after.filter((message) => message.kind === "choice").map((message) => message.body.action.args.personAsked), [false, false, false]);
  assert.deepEqual([writes(), fake.sent], [[], []], "nothing went out");
  // Assigned to the person themselves, it reaches no one else: their claim stands.
  const own = turn({ said: "What's new in Sedna today?" });
  await own.tools.sednaAssign.execute({ action: "assign", id: "1001", to: "me", personAsked: true });
  assert.equal(own.decisions[0].reversible, true);
});

test("sends and assignments ask first unless the person asked; a routine's run always asks unless a rule allows", async (context) => {
  const { fake, turn, writes } = await setup(context);
  const asking = turn({ decide: "ask" });
  const waiting = await asking.tools.sednaMail.execute({ action: "send", to: "kim@brokers.example", subject: "Laycan", text: "Hi" });
  assert.equal(waiting.status, "waiting_for_approval");
  const card = asking.after.find((message) => message.kind === "choice").body;
  assert.deepEqual([card.action.id, card.action.args.team, card.action.args.personAsked], ["sedna_mail.send", "Chartering", false]);
  assert.equal(card.question, 'Shall I send "Laycan" to kim@brokers.example from Sedna (Chartering)?');
  assert.deepEqual(asking.decisions.map((entry) => [entry.reversible, entry.strict]), [[false, false]]);
  await asking.tools.sednaAssign.execute({ action: "assign", id: "1001", to: "Sam" });
  assert.equal(asking.decisions[1].description, "assign the Sedna message \"Fixture recap VOY-101\" to Sam, who Sedna tells");
  assert.equal(asking.decisions[1].reversible, false);
  assert.deepEqual([writes(), fake.sent], [[], []], "nothing went out while it waits");

  // Asked in so many words, naming whom it's for: theirs, so only their own rules make it ask.
  const asked = turn({ said: "Say hi to kim@brokers.example from Sedna" });
  await asked.tools.sednaMail.execute({ action: "send", to: "kim@brokers.example", text: "Hi", personAsked: true });
  assert.equal(asked.decisions[0].reversible, true);
  // Work another bot asked for, and a routine's run, never count as the person asking; a routine asks even with auto-review off.
  const viaBot = turn({ viaBot: true });
  await viaBot.tools.sednaMail.execute({ action: "send", to: "kim@brokers.example", text: "Hi", personAsked: true });
  assert.equal(viaBot.decisions[0].reversible, false);
  const routine = turn({ routineRun: true, decide: "ask" });
  await routine.tools.sednaMail.execute({ action: "send", to: "kim@brokers.example", text: "Hi", personAsked: true });
  await routine.tools.sednaAssign.execute({ action: "assign", id: "1001", to: "Sam", personAsked: true });
  await routine.tools.sednaSort.execute({ action: "tag", id: "1003", tag: "Fixtures" });
  assert.deepEqual(routine.decisions.map((entry) => [entry.reversible, entry.strict]), [[false, true], [false, true], [true, false]]);
  assert.equal(routine.after.filter((message) => message.kind === "choice").length, 3, "each leaves a card");
  // A saved draft a routine would send waits for a card too.
  assert.equal((await routine.tools.sednaMail.execute({ action: "send_draft", id: "1004", personAsked: true })).status, "waiting_for_approval");
  // And a routine never presses Send on a Sedna draft card for the person.
  const settled = [];
  const cards = buildDraftTools({
    turns: { latestMessage: async () => ({ id: "77", body: { status: "pending", to: "kim@brokers.example", text: "Hi", sedna: { team: { id: "11", name: "Chartering" } } } }) },
    call: {}, conversationId: "5", viaBot: false, routineRun: true, appFor: () => ({}), after: [],
    settleDraft: async (id) => {
      settled.push(id);
      return { messages: [] };
    }
  });
  assert.equal((await cards.sendDraft.execute({})).error, "A routine never sends a Sedna draft: the person presses Send on its card.");
  assert.deepEqual(settled, []);
});

test("tags and job references on the person's messages; a job reference is made only when asked; Sedna's 409 finds the one there", async (context) => {
  const { fake, turn, contextOf, writes } = await setup(context);
  const { tools } = turn();
  assert.equal((await tools.sednaSort.execute({ action: "tag", id: "1003", tag: "fixtures" })).status, "done");
  assert.deepEqual(fake.messages.find((message) => message.id === "1003").tags, ["301"]);
  assert.equal((await tools.sednaSort.execute({ action: "untag", id: "1003", tag: "301" })).status, "done");
  assert.deepEqual(fake.messages.find((message) => message.id === "1003").tags, []);
  // Another team's tag, by name or by id, isn't used.
  assert.equal((await tools.sednaSort.execute({ action: "tag", id: "1003", tag: "Ops only" })).error, "No Sedna tag called Ops only in the person's teams. List them with sedna_lists to find its name.");
  assert.equal((await tools.sednaSort.execute({ action: "tag", id: "1003", tag: "302" })).error, "That tag isn't one of the person's teams', so it isn't used. Nothing was changed.");
  assert.equal((await tools.sednaSort.execute({ action: "link_job", id: "1003", job: "VOY-101" })).status, "done");
  assert.deepEqual(fake.messages.find((message) => message.id === "1003").jobs, ["401"]);
  assert.equal((await tools.sednaSort.execute({ action: "unlink_job", id: "1003", job: "VOY-101" })).status, "done");
  assert.equal((await tools.sednaSort.execute({ action: "link_job", id: "1003", job: "VOY-202" })).error, "No Sedna job reference called VOY-202 in the person's teams. List them with sedna_lists to find its name.");

  assert.equal((await tools.sednaSort.execute({ action: "create_job", name: "VOY-303" })).error, "A job reference is made only when the person asks for a new one in so many words. Offer it instead.");
  assert.equal((await tools.sednaSort.execute({ action: "create_job", name: "VOY-303", type: "voyage", personAsked: true })).status, "done");
  const made = writes().at(-1);
  assert.deepEqual([made.route, made.body.data.attributes, made.body.data.relationships.team.data], ["/2019-01-01/job-reference", { name: "VOY-303", type: "voyage" }, [{ type: "team", id: "11" }]]);
  const again = await ACTIONS["sedna_sort.create_job"].run(contextOf(), { name: "VOY-101" });
  assert.deepEqual([again.result.made, again.result.id, again.body.text], [false, "401", "Job reference VOY-101 was already there"]);
  assert.equal(fake.jobs.length, 3, "nothing made twice");

  // In a test copy every check still runs, and nothing changes in Sedna.
  const before = writes().length;
  const copy = await logged(context, () => ACTIONS["sedna_sort.tag"].run(contextOf({ env: TEST_COPY }), { id: "1003", tag: "Fixtures" }));
  assert.equal(writes().length, before);
  assert.deepEqual(copy.lines.map(([fields]) => [fields.kind, fields.message]), [["Sedna change", "1003"]]);
  await assert.rejects(ACTIONS["sedna_sort.tag"].run(contextOf({ env: TEST_COPY }), { id: "1002", tag: "Fixtures" }), { message: NOT_THEIRS });
});

// A voyage number is a job reference's name made of digits: named, it's that job reference, never the one whose id
// those digits happen to be; digits no job reference is called are still its id.
test("a job reference named by digits is the one with that name, and only digits no name has are an id", async (context) => {
  const { fake, turn, contextOf } = await setup(context);
  fake.jobs.push({ id: "7", name: "Alpha", teams: ["11"] }, { id: "9", name: "7", teams: ["11"] });
  const { tools } = turn();
  assert.equal((await tools.sednaSort.execute({ action: "link_job", id: "1003", job: "7" })).status, "done");
  assert.deepEqual(fake.messages.find((message) => message.id === "1003").jobs, ["9"]);
  assert.equal((await tools.sednaSort.execute({ action: "unlink_job", id: "1003", job: "7" })).status, "done");
  assert.deepEqual(fake.messages.find((message) => message.id === "1003").jobs, []);
  assert.equal((await tools.sednaSort.execute({ action: "link_job", id: "1003", job: "401" })).status, "done");
  assert.deepEqual(fake.messages.find((message) => message.id === "1003").jobs, ["401"], "digits no job reference is called are its id");
  const read = fake.requests.length;
  await tools.sednaMessages.execute({ action: "by_job", job: "7" });
  assert.deepEqual(fake.requests.slice(read).map((entry) => entry.route).filter((route) => route.includes("/messageV2")), ["/2019-01-01/job-reference/9/messageV2"]);
  // Sedna's 409 for a name already there answers the job reference with that name, its own id.
  const again = await ACTIONS["sedna_sort.create_job"].run(contextOf(), { name: "7" });
  assert.deepEqual([again.result.made, again.result.id, again.result.name], [false, "9", "7"]);
});

test("Sedna's 409 for a name several of the person's job references have asks which, never says it's outside their teams", async (context) => {
  const { fake, contextOf } = await setup(context);
  fake.jobs.push({ id: "10", name: "Beta", teams: ["11"] }, { id: "11", name: "beta", teams: ["11"] });
  await assert.rejects(ACTIONS["sedna_sort.create_job"].run(contextOf(), { name: "Beta" }),
    { message: "Several Sedna job references match Beta: Beta (10); beta (11). Ask which with ask_with_options." });
});

test("a message is assigned only to an active colleague in its team; Sedna's API can't unassign", async (context) => {
  const { fake, turn } = await setup(context);
  const { tools } = turn();
  assert.equal((await tools.sednaAssign.execute({ action: "assign", id: "1001", to: "Sam Poe", personAsked: true })).status, "done");
  assert.deepEqual(fake.assignments.get("1001"), ["203"]);
  assert.equal((await tools.sednaAssign.execute({ action: "assign", id: "1001", to: "Lee", personAsked: true })).error, "No active Sedna user called Lee is in the message's team. Nothing was changed.");
  assert.equal((await tools.sednaAssign.execute({ action: "assign", id: "1001", to: "Ann", personAsked: true })).error, "No active Sedna user called Ann is in the message's team. Nothing was changed.");
  assert.equal(tools.sednaAssign.description, "Assign a Sedna message in the person's teams (id) to a colleague in its team (to: their name or email " +
    "address, or me); Sedna tells them. It asks first unless the person asked in so many words or a rule allows it. Sedna's API can't take an " +
    "assignment off: the person does that in Sedna.");
  const read = await tools.sednaMessages.execute({ action: "read", id: "1001" });
  assert.deepEqual(read.result.assignedTo, ["Sam Poe"]);
});

test("attachments are saved into the bot's files from Sedna's signed link, and the bot's files go out with a message or a draft", async (context) => {
  const { fake, turn, contextOf, writes, putFile, real } = await setup(context);
  const { tools } = turn();
  const listed = await tools.sednaAttachments.execute({ action: "list", id: "1001" });
  assert.deepEqual(listed.result.documents.map((entry) => [entry.id, entry.name]), [["701", "recap.pdf"]]);
  const saved = await tools.sednaAttachments.execute({ action: "save", id: "1001", document: "recap.pdf" });
  assert.deepEqual(saved.result.saved, ["/files/chat/Sedna/Fixture recap VOY-101/recap.pdf"]);
  assert.equal(String(await readFile(real(saved.result.saved[0]))), "%PDF-1.4 recap of VOY-101");
  const signed = fake.requests.find((entry) => entry.route.startsWith("/signed/"));
  assert.equal(signed.auth, false, "the signed link is fetched without Sedna's key");
  assert.equal((await tools.sednaAttachments.execute({ action: "save", id: "1001", document: "other.pdf" })).error, "Say which attachment by its id or name: recap.pdf (701).");

  const notes = await putFile("/files/chat/notes.txt", "Laycan notes");
  const big = await putFile("/files/chat/big.bin", Buffer.alloc(10 * 1024 * 1024 + 1));
  assert.equal((await tools.sednaMail.execute({ action: "save_draft", to: "kim@brokers.example", text: "See attached", attach: [big] })).error, "/files/chat/big.bin is over 10 MB; attachments added from here are 10 MB at most.");
  assert.equal((await tools.sednaMail.execute({ action: "save_draft", to: "kim@brokers.example", text: "See attached", attach: ["/files/chat/none.txt"] })).error, "There's no file /files/chat/none.txt among your files.");
  assert.equal(writes().length, 0, "nothing is written for a file that can't go");
  const draft = await tools.sednaMail.execute({ action: "save_draft", to: "kim@brokers.example", subject: "Notes", text: "See attached", attach: [notes] });
  assert.equal(draft.status, "done");
  const made = fake.messages.at(-1);
  assert.deepEqual([made.draft, made.sender, made.documents.map((doc) => [doc.name, String(doc.bytes)])], [true, "201", [["notes.txt", "Laycan notes"]]]);
  // A card with attachments: a draft, its files, then sent.
  await sendSednaMessage(contextOf(), { to: "kim@brokers.example", subject: "Recap", text: "Attached", files: [notes] });
  assert.deepEqual(writes().slice(-3).map((entry) => `${entry.method} ${entry.route.replace(/\/message\/\d+/u, "/message/N")}`), ["POST /2019-01-01/message", "POST /2019-01-01/message/N/document", "POST /2019-01-01/message/N/send"]);
  assert.deepEqual(fake.sent.at(-1).documents, ["notes.txt"]);
  // Pat's own draft can be changed, given a file and sent.
  assert.equal((await tools.sednaMail.execute({ action: "update_draft", id: "1004", text: "Kim, can owners do 5-7 Dec?" })).status, "done");
  assert.equal((await tools.sednaMail.execute({ action: "attach", id: "1004", attach: [notes] })).status, "done");
  assert.equal((await tools.sednaMail.execute({ action: "send_draft", id: "1004", personAsked: true })).status, "done");
  assert.deepEqual([fake.sent.at(-1).id, fake.sent.at(-1).team, fake.sent.at(-1).documents], ["1004", "11", ["notes.txt"]]);
});

test("templates and contacts of the person's teams only; contacts change only when asked, keeping what isn't changed", async (context) => {
  const { fake, turn, writes } = await setup(context);
  const { tools, after } = turn();
  assert.deepEqual((await tools.sednaLists.execute({ action: "templates" })).result.map((entry) => entry.name), ["Fixture confirmation", "Signature"]);
  assert.equal((await tools.sednaLists.execute({ action: "template", id: "802" })).error, "That template isn't one of the person's teams' templates. List them with sedna_lists (templates).");
  await tools.sednaDraft.execute({ template: "801", to: "owners@example.com" });
  const card = after.find((message) => message.kind === "draft").body;
  assert.deepEqual([card.subject, card.text, card.sedna.template], ["Fixture confirmed", "Dear owners,\nWe confirm the fixture.", "Fixture confirmation"]);

  assert.equal((await tools.sednaLists.execute({ action: "contact", id: "502" })).error, NOT_THEIR_CONTACT);
  assert.deepEqual((await tools.sednaLists.execute({ action: "contact", id: "501" })).result.emails, ["kim@brokers.example"]);
  assert.equal((await tools.sednaContacts.execute({ action: "create", firstName: "Ana", company: "Owners Co" })).error, "Sedna's contacts are added or changed only when the person asks for exactly that. Offer it instead.");
  assert.equal((await tools.sednaContacts.execute({ action: "create", firstName: "Ana", company: "Owners Co", emails: ["ana@owners.example"], personAsked: true })).status, "done");
  assert.deepEqual(fake.contacts.at(-1).teams, ["11"]);
  assert.equal((await tools.sednaContacts.execute({ action: "update", id: "501", title: "Senior broker", personAsked: true })).status, "done");
  const kim = fake.contacts.find((contact) => contact.id === "501");
  assert.deepEqual([kim.title, kim.company, kim.emailAddresses, kim.teams], ["Senior broker", "Brokers Ltd", ["kim@brokers.example"], ["11"]], "a PUT keeps what wasn't changed");
  assert.equal((await tools.sednaContacts.execute({ action: "update", id: "502", title: "x", personAsked: true })).error, NOT_THEIR_CONTACT);
  assert.equal(writes().length, 2);
});

test("templates past Sedna's first page are listed and read, each page asked once", async (context) => {
  const { fake, turn } = await setup(context);
  const { tools } = turn();
  fake.state.templatePage = 1;
  const pages = () => fake.requests.filter((request) => request.route.endsWith("/template")).map((request) => request.query["page[cursor]"] || "");
  assert.deepEqual((await tools.sednaLists.execute({ action: "templates" })).result.map((entry) => entry.name), ["Fixture confirmation", "Signature"]);
  assert.deepEqual(pages(), ["", "tpl-2"]);
  const signature = await tools.sednaLists.execute({ action: "template", id: "803" });
  assert.deepEqual([signature.result?.name, signature.error], ["Signature", undefined], "the second page's template is the person's");
  assert.equal((await tools.sednaLists.execute({ action: "template", id: "802" })).error, "That template isn't one of the person's teams' templates. List them with sedna_lists (templates).");
});

// A change Sedna never answered is sednaApiAnswers.test.js's "a change Sedna never answered may have gone out…".
test("a change Sedna failed on is never tried again, and the bot is told the person checks in Sedna", async (context) => {
  const { fake, turn, writes } = await setup(context);
  const { tools } = turn();
  fake.state.failNext = 500;
  const failed = await tools.sednaMail.execute({ action: "send", to: "kim@brokers.example", text: "Hi", personAsked: true });
  assert.equal(failed.error, "Sedna had a problem before confirming it, so it isn't known whether the change was made. Say so plainly: the person checks in Sedna before anything is tried again. Don't try again by yourself.");
  assert.equal(writes().length, 1, "never sent again by itself");
});

test("a change Sedna turned away as busy for a moment (429) is sent once more, and sent once", async (context) => {
  const { fake, turn, writes } = await setup(context);
  const { tools } = turn();
  fake.state.busy = 1;
  fake.state.retryAfter = "0";
  assert.equal((await tools.sednaMail.execute({ action: "send", to: "kim@brokers.example", text: "Hi", personAsked: true })).status, "done");
  assert.equal(writes().length, 2, "Sedna refused the first (429), so it was sent once more");
  assert.equal(fake.sent.length, 1);
});

test("a routine reads the events feed from where its last run got to, a bounded amount each run, nothing dropped", async (context) => {
  const { fake, turn } = await setup(context);
  assert.equal(turn().tools.sednaInbox, undefined, "only a routine's run reads the feed");
  const routine = { id: "4", runId: "run-1", createdAt: new Date(Date.now() - 60000).toISOString(), feeds: null };
  const runOnce = async () => {
    const run = turn({ routineRun: true, routine });
    const { result } = await run.tools.sednaInbox.execute({ action: "new" });
    routine.feeds = { ...routine.feeds, ...run.feeds() };
    return result;
  };
  // The first run starts now: older mail isn't new.
  const first = await runOnce();
  assert.deepEqual([first.messages, first.more], [[], false]);
  assert.deepEqual(Object.keys(routine.feeds), ["sedna:9"]);

  const mine = [fake.receive({ subject: "One" }), fake.receive({ team: "12", subject: "Not Pat's" }), fake.receive({ subject: "Two" })];
  const second = await runOnce();
  assert.deepEqual(second.messages.map((message) => message.id), [mine[0], mine[2]], "the person's teams' only, oldest first");
  assert.deepEqual((await runOnce()).messages, [], "nothing handed twice");

  const many = Array.from({ length: 13 }, (_, n) => fake.receive({ subject: `Many ${n}` }));
  const third = await runOnce();
  assert.deepEqual([third.messages.length, third.more], [10, true]);
  assert.equal(third.note, "There's more new mail than one run reads (10 messages, 6 pages of Sedna's feed): say so; the next run carries on from here.");
  const fourth = await runOnce();
  assert.deepEqual([...third.messages, ...fourth.messages].map((message) => message.id), many, "every one, once, in order");
  assert.equal(fourth.more, false);
});

test("every Sedna action is its own switch in plugin.json, and each write is an action", async () => {
  const plugin = JSON.parse(await readFile(new URL("../../plugins/sedna/plugin.json", import.meta.url), "utf8"));
  const listed = plugin.actions.map((action) => action.id).sort();
  const tools = Object.entries({ ...SEDNA_READS, ...SEDNA_WRITES }).flatMap(([tool, actions]) => actions.map((action) => `${tool}.${action}`));
  assert.deepEqual(listed, [...tools, "sedna_draft", "sedna_inbox.new"].sort());
  for (const [tool, actions] of Object.entries(SEDNA_WRITES)) for (const action of actions) assert.ok(ACTIONS[`${tool}.${action}`], `${tool}.${action}`);
});

test("a file past 10 MB is refused for a Sedna message before any of it is read, whatever it was when the card was made", async () => {
  const context = {
    env: LIVE,
    call: {},
    integrations: {
      reachableAccounts: async () => [{ id: "9", pluginId: "sedna", name: "", label: "Acme Shipping", status: "connected", home: true }],
      connections: { accessToken: async () => ({ ...accessOf("k"), api: "http://sedna.invalid/platform" }), appPerson: async () => ({ person: PAT }) }
    },
    // The file grew past 10 MB after the card checked it: its size is known, its bytes are never read.
    files: { store: fileReads(async (_place, virtual) => ({ real: path.join(tmpdir(), "never-read", virtual), stat: { size: 11 * 1024 * 1024 } })) },
    place: { homeId: "1", botId: "3" }
  };
  await assert.rejects(
    sendSednaMessage(context, { to: "kim@brokers.example", subject: "Recap", text: "Attached.", files: ["/files/chat/recap.pdf"] }),
    { message: "recap.pdf is 11 MB; attachments added from here are 10 MB at most. Nothing was changed." }
  );
});

// A Sedna card reads as the person would say it: a draft without a subject named as such, never by its id; the bot's files
// by their names, never their /files paths; and the person assigning a message to themselves told it's to them.
test("a Sedna card names a draft without a subject as such, files by their names, and a message assigned to the person as theirs", () => {
  const question = (id, args) => SEDNA_ACTIONS[id].question(args);
  assert.equal(question("sedna_mail.update_draft", { id: "4417" }), "Shall I change your Sedna draft with no subject?");
  assert.equal(question("sedna_mail.update_draft", { id: "4417", subject: "Laycan" }), 'Shall I change your Sedna draft "Laycan"?');
  assert.equal(question("sedna_mail.send_draft", { id: "4417" }), "Shall I send your Sedna draft with no subject?");
  assert.equal(question("sedna_mail.attach", { id: "4417", files: ["/files/chat/recap.pdf", "/files/bot/Rates/rates.xlsx"] }),
    "Shall I attach recap.pdf and rates.xlsx to your Sedna draft?");
  assert.equal(question("sedna_assign.assign", { subject: "Laycan", to: "me" }), 'Shall I assign "Laycan" to you in Sedna? Sedna tells you.');
  assert.equal(question("sedna_assign.assign", { subject: "Laycan", to: "Sam" }), 'Shall I assign "Laycan" to Sam in Sedna? Sedna tells them.');
});

// Sedna made the draft, then turned down its attachment: the draft is there, so the person never reads "Nothing was
// changed", only that it wasn't sent and where the draft is; and never Sedna's status code.
test("an attachment Sedna turns down after making the draft says the draft is in Sedna Drafts, never that nothing changed", async (context) => {
  const { contextOf, putFile } = await setup(context);
  const notes = await putFile("/files/chat/notes.txt", "Laycan notes");
  const card = contextOf();
  const { accessToken } = card.integrations.connections;
  card.integrations.connections.accessToken = async (...args) => {
    const token = await accessToken(...args);
    const refused = () => new Response(JSON.stringify({ errors: [{ status: "422", detail: "That kind of file isn't allowed" }] }), { status: 422 });
    return { ...token, fetch: (url, options) => (String(url).endsWith("/document") ? Promise.resolve(refused()) : token.fetch(url, options)) };
  };
  const error = await sendSednaMessage(card, { to: "kim@brokers.example", subject: "Recap", text: "Attached", files: [notes] }).then(() => null, (failed) => failed);
  assert.equal(error.person, "Sedna refused it: That kind of file isn't allowed. What was made so far is in your Sedna Drafts: finish or delete it there.");
  assert.match(error.message, /^Sedna refused it: That kind of file isn't allowed\. What was made so far is a draft in the person's Sedna Drafts \(Sedna id \d+\): they finish or delete it there\.$/u);
});

test("an app's script never sends a sign-in code or link on by quoting the message it answers; the person's own Send still does", async (context) => {
  const { fake, contextOf } = await setup(context);
  const coded = fake.receive({ subject: "Your sign-in code", fromEmail: "no-reply@portal.example", text: "Your code is 482913. It expires in 10 minutes." });
  // An app's script's change runs with `script` (appConnected.js changeContext), as the person the run is for.
  const script = { ...contextOf(), script: true };
  const reply = { team: "11", to: "someone@outside.example", text: "See below.", replyTo: coded };
  const NEVER = "The message it answers holds a sign-in code or link, and an app's script never passes one on, so nothing was done.";
  await assert.rejects(sendSednaMessage(script, reply), (error) => error.message === NEVER && error.person === NEVER);
  await assert.rejects(SEDNA_ACTIONS["sedna_mail.save_draft"].run(script, reply), (error) => error.message === NEVER);
  assert.deepEqual([fake.sent, fake.messages.filter((message) => message.draft && message.sender === "201").map((message) => message.id)], [[], ["1004"]], "nothing sent or saved");

  // A script's reply to a message with no code goes as before.
  await sendSednaMessage(script, { ...reply, replyTo: "1001" });
  assert.deepEqual(fake.sent.map((sent) => sent.subject), ["Re: Fixture recap VOY-101"]);
  // The person's own Send of a card, whose bot reads their own teams' mail whole (D-111), quotes it.
  await sendSednaMessage(contextOf(), { ...reply, to: "kim@brokers.example" });
  assert.deepEqual(fake.sent.map((sent) => sent.subject), ["Re: Fixture recap VOY-101", "Re: Your sign-in code"]);
  assert.match(fake.sent[1].html, /Your code is 482913/u);
});

test("a colleague past Sedna's first page of users is found: archived ones on it never hide them", async (context) => {
  const { fake, turn } = await setup(context);
  const { tools } = turn();
  fake.addUsers(30);
  for (const user of fake.users.filter((entry) => entry.firstName === "Crew")) user.archived = true;
  fake.addUsers(1);
  const [active] = fake.users.filter((entry) => entry.firstName === "Crew" && !entry.archived);
  assert.equal((await tools.sednaAssign.execute({ action: "assign", id: "1001", to: "crew", personAsked: true })).status, "done");
  assert.deepEqual(fake.assignments.get("1001"), [active.id]);
});

test("a colleague several active users of the message's team match, none exactly, is asked about, and nothing is assigned", async (context) => {
  const { fake, turn } = await setup(context);
  fake.users.push({ id: "206", firstName: "Sam", lastName: "Kay", individualEmail: "sam.kay@acme.example", teams: ["11"] });
  const { tools } = turn();
  assert.deepEqual(await tools.sednaAssign.execute({ action: "assign", id: "1001", to: "Sam", personAsked: true }), {
    error: "Several colleagues match Sam: Sam Poe (203); Sam Kay (206). Ask which with ask_with_options."
  });
  assert.equal(fake.assignments.get("1001"), undefined);
});

test("a job reference without a name is refused before Sedna is asked", async (context) => {
  const { contextOf, writes } = await setup(context);
  await assert.rejects(ACTIONS["sedna_sort.create_job"].run(contextOf(), { name: "   " }), { message: "Give the job reference's name." });
  assert.deepEqual(writes(), []);
});
