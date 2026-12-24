import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after } from "node:test";
import { resolveAuditActorId } from "@jskit-ai/kernel/server/actions/actionContributorHelpers";
import { createMeter } from "../../packages/account/src/server/meter.js";
import { createComputers, PLACE_HERE } from "../../packages/computer/src/server/computers.js";
import { registerRoutes } from "../../packages/computer/src/server/registerRoutes.js";
import { createBotTeaching } from "../../packages/bots/src/server/botTeaching.js";
import { recordingNotices } from "../support/botDoubles.mjs";
import { memberOptions, startChatRecords } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { callRoute, registeredRoutes } from "../support/routeStandIn.mjs";
import { FREE_RECORDER } from "../support/freeRecorder.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { sealedValuesFor } from "../support/sealedValues.mjs";

// A chat's computer (D-197, D16), through the computer routes as a person's request reaches them: one per chat, run by
// its leader; anyone who can open the chat takes it over and hands it back, each with a line in the chat that its people
// hear of, the leader doesn't act on it meanwhile, and a home member who can't open the chat (a private chat they're not
// in) gets a 404 for all of it. Teaching the leader a task records a take-over of the chat's computer. A stand-in
// replaces the desktop, so this needs no Xvfb or Chrome.

// One connection and one start of the chats' records for the file, stopped after every test's own cleanup has run: each
// test starts its own server's computers on them, in a home of its own.
const fileCleanup = cleanupStack({ after });
const knex = await connectTestDatabase();
fileCleanup.after(() => knex.destroy());
const chatRecords = await startChatRecords(knex, fileCleanup);

// A demonstration as the computer's recorder gives it: a search on example.com.
const DEMO = Object.freeze([
  { at: 0, type: "page", url: "https://www.example.com/", title: "Example" },
  { at: 4, type: "input", tag: "input", label: "Search", value: "kittens", url: "https://www.example.com/" },
  { at: 5, type: "enter", tag: "input", label: "Search", value: "kittens", url: "https://www.example.com/" },
  { at: 7, type: "page", url: "https://www.example.com/s?q=kittens", title: "Results for kittens" }
]);

/**
 * Computers that wake, sleep, browse and record in memory, logging what the bot did on each; `whoNow`, when given, is
 * asked for whom the work is as each step runs, into `heard`. A paste is put in when its browser's page has the focus
 * (`focused`), and kept in `pasted`.
 */
function fakeDesktops(log, { whoNow = null, heard = [], pasted = [], focused = true } = {}) {
  return ({ changed, store }) => {
    const states = new Map();
    const recording = new Set();
    const status = (computerId) => ({ state: states.get(String(computerId)) || "asleep", url: "", error: "" });
    const did = (what) => async (computerId) => {
      log.push(`${what} ${computerId}`);
      return { url: "https://example.com", title: "Page", text: "", screenshot: await store(computerId, Buffer.from("jpeg")) };
    };
    return {
      async wake(computerId) {
        states.set(String(computerId), "awake");
        await changed(computerId, status(computerId));
      },
      async sleep(computerId) {
        states.set(String(computerId), "asleep");
        await changed(computerId, status(computerId));
      },
      async reset(computerId) {
        log.push(`reset ${computerId}`);
        states.set(String(computerId), "asleep");
        await changed(computerId, status(computerId));
      },
      browse: did("browsed"),
      startRecording: async (computerId) => {
        recording.add(String(computerId));
      },
      stopRecording: async (computerId) => (recording.delete(String(computerId)) ? { events: DEMO } : null),
      act: (computerId) => {
        if (whoNow) heard.push(whoNow());
        return did("acted")(computerId);
      },
      startSignIn: did("started a sign-in"),
      screenshot: (computerId) => store(computerId, Buffer.from("jpeg")),
      fill: async (computerId) => {
        log.push(`filled ${computerId}`);
        return { filled: ["username", "password"], url: "https://shop.example.com/login" };
      },
      // A paste (D-282): put in when its browser's page has the focus (`focused`), kept in `pasted`.
      paste: async (computerId, text) => {
        if (!focused) return { inserted: false };
        pasted.push([String(computerId), text]);
        return { inserted: true };
      },
      signInPage: async () => ({ url: "", inChain: false, startedFrom: "" }),
      endSignIn: async () => {},
      hold: () => {},
      screen: () => null,
      status,
      shutdown: async () => {}
    };
  };
}

/**
 * A home with three people and two bots: Family (public: Anna, Ben) with Tripbot and Chef, and Plans (private: Anna,
 * Ben) with Tripbot. Carla is in the home and in neither chat.
 */
async function rossiHome(context) {
  const people = (await knex("users").orderBy("id").limit(3).pluck("id")).map(String);
  assert.equal(people.length, 3, "the test database needs three users");
  const [anna, ben, carla] = people;
  const [row] = await knex("workspaces").insert({ slug: `rossi-${randomBytes(5).toString("hex")}`, name: "Rossi", owner_user_id: anna, is_personal: false }).returning("id");
  const homeId = String(row.id);
  context.after(() => knex("workspaces").where({ id: homeId }).del());
  await knex("workspace_memberships").insert(people.map((id, index) => ({ workspace_id: homeId, user_id: id, role_sid: index ? "member" : "owner", status: "active" })));
  const bots = {};
  for (const name of ["Tripbot", "Chef"]) {
    bots[name] = String((await knex("bots").insert({ workspace_id: homeId, made_by: anna, name, color: "#1E86FC" }).returning("id"))[0].id);
  }
  const family = await seedChat(knex, { homeId, kind: "public", title: "Family", people: [anna, ben], bots: [bots.Tripbot, bots.Chef] });
  const plans = await seedChat(knex, { homeId, kind: "private", title: "Plans", people: [anna, ben], bots: [bots.Tripbot] });
  return { homeId, anna, ben, carla, bots, family, plans };
}

/**
 * One server's computers and the computer routes, on the file's records, with what they told people kept. `paused`: the
 * home's paused message, as the meter answers it (D-73). `pasted` and `focused`: the stand-in desktops' (fakeDesktops).
 * `meter`: the server's, and `heard`, whom it says each of the
 * bot's steps is for; `secret`: the one other servers sign their requests with.
 */
async function startComputers(context, { paused = null, meter = createMeter({ recorder: FREE_RECORDER }), heard, secret = null, pasted, focused } = {}) {
  const { records, computer: resources, systemContext } = chatRecords;
  const log = [];
  const told = [];
  const notices = recordingNotices(told);
  const files = { store: fileStoreIn(await tempFolder(context, "mercbot-chat-computers-")), media: { on: false }, shell: { available: () => false } };
  const computers = createComputers({
    resources,
    systemContext,
    directory: records.directory,
    chats: records.chats,
    messages: records.messages,
    env: { ...testServerEnv(), MERCBOT_SERVER_ID: `chat-computers-${randomBytes(4).toString("hex")}` },
    notices,
    files,
    meter,
    placement: { ...PLACE_HERE, secret },
    createManager: fakeDesktops(log, { whoNow: heard && meter.currentMeter, heard, pasted, focused }), sealed: sealedValuesFor({ ...testServerEnv(), MERCBOT_SERVER_ID: `chat-computers-${randomBytes(4).toString("hex")}` }) });
  await computers.register({ address: "127.0.0.1", port: 9 });
  context.after(() => computers.shutdown());
  const routes = registeredRoutes((http) => registerRoutes(http, { computer: computers, files, records, streams: new Set(), meter: { pausedMessage: async () => paused } }));
  return { records, computers, routes, log, told, notices, files };
}

/**
 * A person's request to the computer route `key` ("METHOD path"), answered: { status, body }. `manages`: they're one of
 * the home's owners and admins.
 */
async function answer(routes, key, { homeId, userId, params = {}, body = {}, manages = false }) {
  const permissions = manages ? ["workspace.settings.update"] : [];
  const route = routes.get(key);
  assert.ok(route, `the route ${key} is registered`);
  const request = {
    params: { workspaceSlug: `home-${homeId}`, ...params },
    query: {},
    body,
    workspace: { id: homeId },
    user: { id: userId },
    permissions,
    callOptions: async () => memberOptions({ userId, homeId, role: manages ? "owner" : "member", permissions })
  };
  const { status, body: answered } = await callRoute(route.handler, request, { status: 200 });
  return { status, body: answered };
}

/** A person's request to a route of a chat's computer, `route` under the chat's path, answered as `answer` does. */
function ask(routes, method, route, { chatId, params = {}, ...asked }) {
  return answer(routes, `${method} /api/w/:workspaceSlug/chats/:chatId${route}`, { ...asked, params: { chatId: String(chatId), ...params } });
}

test("the chat's people take over its computer and hand it back, and its leader waits meanwhile", async (context) => {
  const { records, computers, routes, log, told } = await startComputers(context);
  const { homeId, anna, ben, carla, family, plans } = await rossiHome(context);
  const names = await records.chats.names([anna, ben, carla], memberOptions({ userId: anna, homeId }));
  const computer = family.id;
  const as = (userId) => ({ homeId, userId, chatId: family.id });

  // Carla joins Family, which is public, and takes over its computer (D16; a seat first, D-74 amended 2026-12-23).
  await knex("chat_people").insert({ conversation_id: family.id, workspace_id: homeId, user_id: carla });
  const taken = await ask(routes, "POST", "/computer/take-over", as(carla));
  assert.equal(taken.status, 200);
  assert.equal(taken.body.control.userId, carla);
  assert.equal(taken.body.control.name, names.get(carla));
  assert.deepEqual(taken.body.messages.map((message) => message.body.text), [`${names.get(carla)} took over the chat's computer.`]);
  const timeline = await records.messages.timeline(family.id, {}, memberOptions({ userId: anna, homeId }));
  assert.equal(timeline.messages.at(-1).body.text, `${names.get(carla)} took over the chat's computer.`, "the line is in the chat");
  // The chat's people and Carla hear of the line and of the control, on any server.
  const heard = (type) => told.filter((notice) => notice.topic === "bots" && notice.event.type === type).at(-1);
  assert.deepEqual(heard("messages").keys.sort(), [anna, ben, carla].sort());
  assert.deepEqual(heard("computer").event, { type: "computer", chatId: family.id, control: taken.body.control });
  const status = await ask(routes, "GET", "/computer", as(anna));
  assert.equal(status.body.state, "awake", "taking over woke it");
  assert.equal(status.body.control.userId, carla, "the computer's status says who has control");

  // While Carla has control, Family's leader doesn't act on its computer; Plans' computer is another.
  for (const work of [() => computers.browse(computer, "https://example.com"), () => computers.act(computer, "click"), () => computers.screenshot(computer),
    () => computers.fill(computer, { site: "Shop" }), () => computers.startSignIn(computer, "https://example.com/login")]) {
    await assert.rejects(work(), (error) => error.statusCode === 409 && error.code === "computer_person_in_control" &&
      error.message === `${names.get(carla)} has control of this chat's computer. Wait until they hand it back.`);
  }
  await computers.browse(plans.id, "https://example.com");
  assert.deepEqual(log, [`browsed ${plans.id}`], "only Plans' computer did anything");
  assert.equal((await computers.status(computer)).state, "awake", "its status still answers");

  // Ben takes it from Carla, and the line names her; Anna, not the one with control, hands it back.
  const again = await ask(routes, "POST", "/computer/take-over", as(ben));
  assert.equal(again.body.messages[0].body.text, `${names.get(ben)} took over the chat's computer from ${names.get(carla)}.`);
  assert.equal(again.body.control.userId, ben);
  const back = await ask(routes, "POST", "/computer/hand-back", as(anna));
  assert.deepEqual({ status: back.status, control: back.body.control }, { status: 200, control: null });
  assert.equal(back.body.messages[0].body.text, `${names.get(anna)} handed the chat's computer back.`);
  assert.equal(heard("computer").event.control, null);
  assert.equal((await ask(routes, "GET", "/computer", as(ben))).body.control, null);
  await computers.browse(computer, "https://example.com");
  assert.equal(log.at(-1), `browsed ${computer}`, "the leader acts on it again");
  // Handing back what nobody controls changes nothing.
  assert.deepEqual((await ask(routes, "POST", "/computer/hand-back", as(carla))).body, { messages: [], control: null });

  // A password typed in lists the site among the computer's sign-ins; a computer that sleeps is its leader's again.
  await computers.fill(computer, { site: "Shop" });
  assert.deepEqual((await computers.status(computer)).signIns.map(({ label, kind }) => ({ label, kind })), [{ label: "Shop", kind: "site" }]);
  await ask(routes, "POST", "/computer/take-over", as(carla));
  await computers.sleep(computer);
  assert.equal((await computers.status(computer)).control, null, "sleep ends a take-over");
});

// Changing what is on a chat's computer is for its people (D-74 amended 2026-12-23), as writing in the chat is: Carla
// may open the public room Family and watch its computer, but takes it over, pastes into it and opens a file on it only
// once she has joined.
test("someone who reads a public room without joining it can't take over, paste into or open a file on its computer: 403 join first", async (context) => {
  const { computers, routes } = await startComputers(context);
  const { homeId, carla, family } = await rossiHome(context);
  const as = { homeId, userId: carla, chatId: family.id };
  const joinFirst = { status: 403, body: { error: "Join this room to use its computer.", code: "bots_chat_join_first" } };
  assert.deepEqual(await ask(routes, "POST", "/computer/take-over", as), joinFirst);
  assert.deepEqual(await ask(routes, "POST", "/computer/paste", { ...as, body: { text: "hello" } }), joinFirst);
  assert.deepEqual(await ask(routes, "POST", "/computer/open", { ...as, body: { path: "/files/chat/plan.docx" } }), joinFirst);
  assert.equal((await computers.status(family.id)).control, null, "nobody took it over");
  assert.equal((await ask(routes, "GET", "/computer", as)).status, 200, "she still watches it");
});

// D-282: the person in control pastes text into the computer, through the one route that checks they're in control: put
// straight into the page of its browser that has the focus, exactly; with another window in front, nothing is done there
// and the page types it, after asking again with only what the keyboard types. The chat's line says how many characters,
// never what. The stand-in desktop says whether its browser's page has the focus (`focused`) and keeps what it was given.

/** Anna, in control of Family's computer, and her paste: `paste(body)` answers { status, body }. */
async function pasting(context, { focused = true } = {}) {
  const pasted = [];
  const { records, routes, told } = await startComputers(context, { pasted, focused });
  const home = await rossiHome(context);
  const { homeId, anna, family } = home;
  const names = await records.chats.names([anna], memberOptions({ userId: anna, homeId }));
  await ask(routes, "POST", "/computer/take-over", { homeId, userId: anna, chatId: family.id });
  const paste = (body, userId = anna) => ask(routes, "POST", "/computer/paste", { homeId, userId, chatId: family.id, body });
  const lines = async () => (await records.messages.timeline(family.id, {}, memberOptions({ userId: anna, homeId }))).messages.map((message) => message.body.text);
  return { ...home, name: names.get(anna), paste, pasted, lines, told };
}

test("a paste goes into the browser's page that has the focus exactly, and the chat's line says how many characters, never what", async (context) => {
  const { anna, ben, family, name, paste, pasted, lines, told } = await pasting(context);
  const text = "Café 😀 中文\nok";
  const answer = await paste({ text });
  assert.equal(answer.status, 200);
  assert.deepEqual(pasted, [[family.id, text]], "the exact text, once");
  assert.equal(answer.body.inserted, true);
  assert.deepEqual(answer.body.messages.map((message) => message.body), [
    { text: `${name} pasted 12 characters into the computer.`, icon: "computer", computer: { chatId: family.id, control: anna } }
  ]);
  assert.equal((await lines()).at(-1), `${name} pasted 12 characters into the computer.`, "the line is in the chat");
  assert.deepEqual(told.filter((notice) => notice.event.type === "messages").at(-1).keys.sort(), [anna, ben].sort(), "the chat's people hear of it");
});

test("with another window in front of the browser, nothing is pasted or posted, and the page is told to type it", async (context) => {
  const { paste, pasted, lines } = await pasting(context, { focused: false });
  const before = await lines();
  const answer = await paste({ text: "Café menu" });
  assert.deepEqual({ status: answer.status, body: answer.body }, { status: 200, body: { inserted: false, messages: [] } });
  assert.deepEqual(pasted, [], "the stand-in desktop was asked, and put nothing in");
  assert.deepEqual(await lines(), before, "no line yet");
});

test("a typed paste is posted once, never put into the browser, and holds only what the keyboard types", async (context) => {
  const { name, paste, pasted, lines } = await pasting(context, { focused: false });
  const typed = await paste({ text: "Hello\nthere", typed: true });
  assert.deepEqual([typed.status, typed.body.inserted, typed.body.messages.map((message) => message.body.text)], [200, false, [`${name} pasted 11 characters into the computer.`]]);
  assert.deepEqual(pasted, [], "nothing went through the browser");
  const accented = await paste({ text: "Café", typed: true });
  assert.deepEqual({ status: accented.status, code: accented.body.code, error: accented.body.error }, {
    status: 400, code: "computer_paste_untypable", error: "Some characters (accented letters, other alphabets, emoji) can only be pasted into the computer's browser."
  });
  assert.equal((await lines()).filter((line) => line.includes("pasted")).length, 1, "one line, for the paste typed");
});

test("one character pasted is said in the singular", async (context) => {
  const { name, paste } = await pasting(context);
  assert.equal((await paste({ text: "x" })).body.messages[0].body.text, `${name} pasted 1 character into the computer.`);
});

test("only the person in control pastes into the computer: anyone else is refused, and nothing is pasted or posted", async (context) => {
  const { ben, paste, pasted, lines } = await pasting(context);
  const before = await lines();
  const refused = { status: 409, code: "computer_not_in_control", error: "Only the person in control of the computer can paste into it. Take over first." };
  for (const typed of [false, true]) {
    const benAsks = await paste({ text: "Hello", typed }, ben);
    assert.deepEqual({ status: benAsks.status, code: benAsks.body.code, error: benAsks.body.error }, refused, `typed: ${typed}`);
  }
  assert.deepEqual([pasted, await lines()], [[], before], "nothing pasted, no line");
});

test("a paste into the browser holds 20,000 characters, a typed one 5,000, and each over says so", async (context) => {
  const { paste } = await pasting(context);
  const answer = async (body) => {
    const { status, body: said } = await paste(body);
    return { status, code: said.code, error: said.error };
  };
  assert.deepEqual(await answer({ text: "x".repeat(23481) }), {
    status: 400, code: "computer_paste_too_long", error: "That's 23,481 characters; the most you can paste is 20,000."
  });
  assert.equal((await answer({ text: "😀".repeat(20000) })).status, 200, "20,000 characters, whatever their bytes");
  assert.deepEqual(await answer({ text: "x".repeat(6200), typed: true }), {
    status: 400, code: "computer_paste_too_long", error: "That's 6,200 characters; the most you can paste outside the computer's browser is 5,000."
  });
  assert.equal((await answer({ text: "x".repeat(5000), typed: true })).status, 200, "5,000 typed is allowed");
});

test("a paste of nothing is refused, saying so", async (context) => {
  const { paste, pasted } = await pasting(context);
  for (const text of ["", 12, null, undefined]) {
    const answer = await paste({ text });
    assert.deepEqual({ status: answer.status, code: answer.body.code, error: answer.body.error }, {
      status: 400, code: "computer_paste_empty", error: "There's nothing to paste."
    }, String(text));
  }
  assert.deepEqual(pasted, []);
});

// D-269: a server running a computer for another runs each operation for the whole of whom the work that asked for it
// was for (its home, person, bot, recurring task and kind of work, and since 7 Dec 2026 its chat, the chat's kind, its
// app and the person's message whose turn it is, D-73), so a browser step's model call there is held for them and
// recorded in their turn; an operation asked outside anyone's work is no one's there either, as on the server that
// asked, never tracked for no one, which would record its calls with no home.
test("an operation another server forwards runs for all of whom its work was for, and one from no one's work is tracked for no one", async (context) => {
  const heard = [];
  const { computers } = await startComputers(context, { heard, secret: "between-servers" });
  const { homeId, anna, bots, family } = await rossiHome(context);
  const who = {
    userId: anna, botId: bots.Tripbot, workspaceId: homeId, task: { kind: "routine", id: "7" }, work: "background",
    chatId: String(family.id), chatKind: "app", appId: "a_trips", turnId: "9001"
  };
  const forwarded = (meter) => computers.answer({ "x-mercbot-internal": "between-servers" }, {
    operation: "act", computerId: family.id, args: ["Scroll down"], meter
  });

  await forwarded(who);
  await forwarded(null);

  assert.deepEqual(heard, [who, null]);
});

// Every way in to a chat's computer (D-197): its status, wake, screen ticket, take-over, hand-back, a paste, reset, a file opened
// on it, its live stream and its screenshots.
const COMPUTER_ROUTES = Object.freeze([["GET", "/computer"], ["POST", "/computer/wake"], ["POST", "/computer/ticket"], ["POST", "/computer/take-over"],
  ["POST", "/computer/hand-back"], ["POST", "/computer/paste"], ["POST", "/computer/reset"], ["POST", "/computer/open"], ["GET", "/computer/stream"], ["GET", "/computer/screenshots/:name"]]);

test("a home member who can't open a private chat gets a 404 for its computer, and so does anyone naming another home's chat", async (context) => {
  const { records, computers, routes } = await startComputers(context);
  const { homeId, anna, carla, plans, family } = await rossiHome(context);
  const elsewhere = await rossiHome(context);
  const screenshot = { name: `${plans.id}-${"a".repeat(16)}.jpg` };
  for (const [method, route] of COMPUTER_ROUTES) {
    const carlaAsks = await ask(routes, method, route, { homeId, userId: carla, chatId: plans.id, params: screenshot });
    assert.deepEqual({ status: carlaAsks.status, code: carlaAsks.body?.code }, { status: 404, code: "computer_not_found" }, `${method} ${route}`);
    // Anna in her own home naming a chat of another home, Family there, which is public in its own home.
    const annaAsks = await ask(routes, method, route, { homeId, userId: anna, chatId: elsewhere.family.id, params: screenshot });
    assert.deepEqual({ status: annaAsks.status, code: annaAsks.body?.code }, { status: 404, code: "computer_not_found" }, `another home's ${method} ${route}`);
  }
  // The same through the capability; an address with no chat names no computer.
  await assert.rejects(computers.takeOver(plans.id, memberOptions({ userId: carla, homeId })), { statusCode: 404, code: "computer_not_found" });
  const noChat = await ask(routes, "GET", "/computer", { homeId, userId: anna, chatId: "x" });
  assert.equal(noChat.status, 404, "a computer is a chat's: without one there's none");
  // Nothing changed in the private chat: no line, no control, and Anna, who's in it, can take it over.
  assert.deepEqual((await records.messages.timeline(plans.id, {}, memberOptions({ userId: anna, homeId }))).messages, []);
  assert.equal((await computers.status(plans.id)).control, null);
  const annaTakes = await ask(routes, "POST", "/computer/take-over", { homeId, userId: anna, chatId: plans.id });
  assert.equal(annaTakes.status, 200);
  assert.equal(annaTakes.body.control.userId, anna);
  assert.equal((await computers.status(family.id)).control, null, "Family's computer is another");
});

test("a chat's computer is reset by whoever started the chat or the home's owners and admins; a direct chat's by its person alone", async (context) => {
  const { routes, log } = await startComputers(context);
  const { homeId, anna, ben, carla, bots, family } = await rossiHome(context);
  // Kitchen, which Ben started with Carla, and Carla's direct chat with Chef; Family is Anna's.
  const kitchen = await seedChat(knex, { homeId, title: "Kitchen", people: [ben, carla], bots: [bots.Chef], madeBy: ben });
  const carlas = await seedChat(knex, { homeId, direct: { userId: carla, botId: bots.Chef } });
  const reset = async (userId, chat, manages = false) => {
    const answer = await ask(routes, "POST", "/computer/reset", { homeId, userId, chatId: chat.id, manages });
    return answer.status === 200 ? answer.status : { status: answer.status, code: answer.body?.code, error: answer.body?.error };
  };
  const refused = {
    status: 403, code: "computer_reset_forbidden",
    error: "Only the person who started this chat and the home's owners and admins can reset its computer."
  };

  assert.deepEqual(await reset(carla, kitchen), refused, "Carla is in Kitchen, but didn't start it");
  assert.deepEqual(await reset(ben, family), refused, "nor did Ben start Family");
  const hidden = { status: 404, code: "computer_not_found", error: "That computer isn't here." };
  assert.deepEqual(await reset(ben, carlas), hidden, "Carla's direct chat is Private: nobody else reaches its computer");
  assert.deepEqual(await reset(anna, carlas, true), hidden, "not even the home's owner");
  assert.deepEqual(log, [], "no computer was reset");

  assert.equal(await reset(ben, kitchen), 200, "Ben started Kitchen");
  assert.equal(await reset(anna, kitchen, true), 200, "Anna is the home's owner");
  assert.equal(await reset(carla, carlas), 200, "Carla's own direct chat");
  assert.deepEqual(log, [`reset ${kitchen.id}`, `reset ${kitchen.id}`, `reset ${carlas.id}`]);
});

test("Settings → Reset starts fresh the computers of every chat the person is alone in, hidden ones and past a page of their chats, never an archived one, and only computers there are", async (context) => {
  const { routes, log } = await startComputers(context);
  const { homeId, ben, carla, bots } = await rossiHome(context);
  // Kitchen has Ben too, so its computer stays; Carla is alone with Chef in 120 chats, more than a page of her list.
  const kitchen = await seedChat(knex, { homeId, title: "Kitchen", people: [ben, carla], bots: [bots.Chef], madeBy: ben });
  const alone = (await knex("conversations")
    .insert(Array.from({ length: 120 }, (_, index) => ({ workspace_id: homeId, kind: "public", title: `Notes ${index}`, made_by: carla })))
    .returning("id")).map((row) => String(row.id));
  await knex("chat_people").insert(alone.map((id) => ({ workspace_id: homeId, conversation_id: id, user_id: carla })));
  await knex("chat_bots").insert(alone.map((id) => ({ workspace_id: homeId, conversation_id: id, bot_id: bots.Chef, position: 0 })));
  // She has hidden one of them, and archived another: an archived chat is read-only (D-101), its computer too.
  await knex("chat_people").where({ conversation_id: alone[50], user_id: carla }).update({ hidden: true });
  await knex("conversations").where({ id: alone[60] }).update({ archived_at: knex.fn.now() });
  // The chats with a computer: one with a saved browser past the first page, one that ran and none saved yet, the
  // hidden one's, the archived one's and Kitchen's; the others never had one, so there's nothing to reset there.
  const used = [alone[110], alone[3], alone[50]];
  await knex("chat_browser_state").insert({ conversation_id: used[0], workspace_id: homeId });
  await knex("chat_computers").insert([used[1], used[2], alone[60], kitchen.id].map((id) => ({ conversation_id: id, workspace_id: homeId, server_id: "gone", state: "asleep" })));
  assert.deepEqual(await answer(routes, "POST /api/w/:workspaceSlug/computers/reset", { homeId, userId: carla }), { status: 200, body: { reset: 3 } });
  assert.deepEqual([...log].sort(), used.map((id) => `reset ${id}`).sort(), "every computer in a chat she's alone in, not the archived one's nor Kitchen's");
});

test("teaching a chat's leader takes over the chat's computer to record, and stopping hands it back and teaches it", async (context) => {
  const { records, computers, told, notices } = await startComputers(context);
  const { homeId, anna, ben, carla, bots, family, plans } = await rossiHome(context);
  const as = (userId) => memberOptions({ userId, homeId });
  const names = await records.chats.names([anna, ben], as(anna));
  const pending = [];
  const wrote = [];
  const saved = [];
  const teaching = createBotTeaching({
    records,
    computer: computers,
    integrations: {
      createSkill: async (skill, options) => {
        saved.push({ name: skill.name, by: String(resolveAuditActorId(options.context)) });
        return { id: "77", name: skill.name };
      }
    },
    notices,
    background: { add: (work) => pending.push(work) },
    writeSkill: async (lines) => {
      wrote.push(lines);
      return { name: "Search for kittens", steps: ["Open example.com", "Search for kittens"], input: null };
    }
  });
  // The chat's computer, which Tripbot, Family's first bot, leads (D-197).
  const seat = family.id;

  // Teaching is a person's in a chat they can open, for a bot in it that leads it.
  await assert.rejects(teaching.startTeaching(family.id, bots.Chef, as(ben)), (error) => error.statusCode === 409 && error.code === "bots_not_leader" &&
    error.message === "Only Tripbot uses this chat's computer, so teach Tripbot instead, or make this bot the leader in Chat details.");
  await assert.rejects(teaching.startTeaching(plans.id, bots.Tripbot, as(carla)), { statusCode: 404, code: "bots_bot_not_in_chat" });
  await assert.rejects(teaching.startTeaching(plans.id, bots.Chef, as(anna)), { statusCode: 404, code: "bots_bot_not_in_chat" });
  assert.equal((await computers.status(plans.id)).control, null, "nothing was taken over");
  assert.equal((await computers.status(seat)).control, null, "nor Family's computer for Chef");

  // Ben teaches Tripbot in Family: he takes over the chat's computer, and Tripbot waits while he records.
  const started = await teaching.startTeaching(family.id, bots.Tripbot, as(ben));
  assert.deepEqual({ recording: started.recording, userId: started.control.userId }, { recording: true, userId: ben });
  await assert.rejects(computers.browse(seat, "https://example.com"), { statusCode: 409, code: "computer_person_in_control" });
  const stopped = await teaching.stopTeaching(family.id, bots.Tripbot, {}, as(ben));
  assert.equal(stopped.control, null);
  assert.deepEqual(stopped.messages.map((message) => [message.role, message.body.text]), [
    ["system", `${names.get(ben)} handed the chat's computer back.`],
    ["user", "I've finished recording. Please learn from it."]
  ]);
  const finished = stopped.messages[1];
  assert.equal(finished.authorUserId, ben, "the finished message is Ben's");
  assert.equal(finished.body.recording, undefined, "the page never gets the recording (toMessage)");
  assert.equal((await computers.status(seat)).control, null, "the computer is Tripbot's to use again");

  // Tripbot learns in the background, in Family, as Ben: the skill is his (personal skills), and the recording goes.
  await Promise.all(pending);
  assert.deepEqual(wrote, [[
    '0s: page loaded: "Example" (https://www.example.com/)',
    '4s: typed "kittens" into "Search" on example.com',
    '5s: pressed Enter in "Search" (value "kittens")',
    '7s: page loaded: "Results for kittens" (https://www.example.com/s?q=kittens)'
  ]], "the demonstration recorded on the chat's computer, once");
  assert.deepEqual(saved, [{ name: "Search for kittens", by: ben }]);
  const { messages } = await records.messages.timeline(family.id, {}, as(anna));
  const fromTripbot = messages.filter((message) => message.role === "bot");
  assert.ok(fromTripbot.every((message) => message.authorBotId === bots.Tripbot));
  assert.deepEqual(fromTripbot.map((message) => message.body.text), [
    "Got your recording, thanks. Pulling it up now.",
    "You worked on example.com and ended up on \"Results for kittens\".",
    [
      "I've saved your recording as a skill: [Search for kittens](skill:77)",
      "",
      "Here's what I learned:",
      "",
      "1. Open example.com",
      "2. Search for kittens",
      "",
      "It doesn't need anything new from you each time. I'll use quicker ways where it's safe and my browser when I need it. " +
        "I've deleted the recording now that I've learned from it.",
      "",
      "Want me to try it now?"
    ].join("\n")
  ]);
  const stored = await knex("messages").where({ id: finished.id }).first("body");
  assert.deepEqual({ chip: stored.body.chip, recording: stored.body.recording }, { chip: "Learn from the recording", recording: undefined },
    "the recording is deleted once learned, the chip stays");
  assert.ok(messages.some((message) => message.id === finished.id));
  const working = told.filter((notice) => notice.topic === "bots" && notice.event.type === "working");
  assert.deepEqual([working[0].event.working, working.at(-1).event.working], [true, false]);
  assert.deepEqual(working[0].keys.sort(), [anna, ben].sort(), "Family's people and Ben hear Tripbot working");

  // Discarding keeps no recording: the hand-back's line, and no message to learn from.
  await teaching.startTeaching(family.id, bots.Tripbot, as(anna));
  const discarded = await teaching.stopTeaching(family.id, bots.Tripbot, { discard: true }, as(anna));
  assert.deepEqual(discarded.messages.map((message) => message.body.text), [`${names.get(anna)} handed the chat's computer back.`]);
  assert.equal(pending.length, 1, "nothing more to learn");
});

test("only the person recording a demonstration turns it into a skill: another person in the chat is refused and the recording goes on", async (context) => {
  const { records, computers, notices } = await startComputers(context);
  const { homeId, anna, ben, bots, family } = await rossiHome(context);
  const as = (userId) => memberOptions({ userId, homeId });
  const saved = [];
  const pending = [];
  const teaching = createBotTeaching({
    records,
    computer: computers,
    integrations: { createSkill: async (skill, options) => (saved.push(String(resolveAuditActorId(options.context))), { id: "78", name: skill.name }) },
    notices,
    background: { add: (work) => pending.push(work) },
    writeSkill: async () => ({ name: "Search for kittens", steps: ["Search for kittens"], input: null })
  });
  await teaching.startTeaching(family.id, bots.Tripbot, as(ben));
  await assert.rejects(teaching.stopTeaching(family.id, bots.Tripbot, {}, as(anna)), {
    statusCode: 403,
    code: "bots_teach_not_yours",
    message: "Only the person recording this demonstration can finish it. You can hand the computer back instead."
  });
  assert.equal((await computers.status(family.id)).control.userId, ben, "Ben still has the computer");
  const stopped = await teaching.stopTeaching(family.id, bots.Tripbot, {}, as(ben));
  assert.equal(stopped.messages.at(-1).authorUserId, ben);
  await Promise.all(pending);
  assert.deepEqual(saved, [ben], "the skill is Ben's, made from his whole recording");
});

test("finishing a demonstration nobody recorded is refused in words and posts nothing to learn from", async (context) => {
  const { records, computers, notices } = await startComputers(context);
  const { homeId, ben, bots, family } = await rossiHome(context);
  const as = (userId) => memberOptions({ userId, homeId });
  const pending = [];
  const teaching = createBotTeaching({
    records,
    computer: computers,
    integrations: { createSkill: async () => assert.fail("nothing is learned") },
    notices,
    background: { add: (work) => pending.push(work) },
    writeSkill: async () => assert.fail("nothing is learned")
  });
  // Ben took the computer over himself, without teaching: there's no recording to finish.
  await computers.takeOver(family.id, as(ben));
  await assert.rejects(teaching.stopTeaching(family.id, bots.Tripbot, {}, as(ben)), {
    statusCode: 409, code: "bots_recording_missing", message: "There's no recording to stop."
  });
  const { messages } = await records.messages.timeline(family.id, {}, as(ben));
  assert.equal(messages.filter((message) => message.body.chip === "Learn from the recording").length, 0, "no finished message");
  assert.deepEqual(pending, [], "nothing to learn from");
});

test("an archived chat's computer is read-only: it isn't woken, taken over, pasted into, reset or given a file, and can still be watched and handed back", async (context) => {
  const { computers, routes, log } = await startComputers(context);
  const { homeId, anna, family } = await rossiHome(context);
  await computers.wake(family.id);
  await computers.takeOver(family.id, memberOptions({ userId: anna, homeId }));
  await knex("conversations").where({ id: family.id }).update({ archived_at: new Date() });
  const asAnna = { homeId, userId: anna, chatId: family.id, manages: true };
  const refused = { status: 409, code: "bots_chat_archived", error: "This chat is archived. Unarchive it to continue." };
  for (const route of ["/computer/wake", "/computer/take-over", "/computer/paste", "/computer/reset", "/computer/open"]) {
    const answer = await ask(routes, "POST", route, { ...asAnna, body: { text: "abc" } });
    assert.deepEqual({ status: answer.status, code: answer.body?.code, error: answer.body?.error }, refused, route);
  }
  assert.deepEqual(log, [], "nothing was reset, nor anything else done on it");
  // Watching reads it, and handing back what someone holds only lets it go.
  const watched = await ask(routes, "GET", "/computer", asAnna);
  assert.deepEqual([watched.status, watched.body.state, watched.body.control?.userId], [200, "awake", anna]);
  assert.equal((await ask(routes, "POST", "/computer/hand-back", asAnna)).body.control, null);
});

test("a paused home's computer isn't woken, taken over or given a file while it's asleep, saying why; one awake still is", async (context) => {
  const paused = "This home is paused. Its work starts again once it's unpaused.";
  const { computers, routes } = await startComputers(context, { paused });
  const { homeId, anna, family, plans } = await rossiHome(context);
  const asAnna = (chatId) => ({ homeId, userId: anna, chatId, manages: true });
  for (const route of ["/computer/wake", "/computer/take-over", "/computer/open"]) {
    const answer = await ask(routes, "POST", route, asAnna(family.id));
    assert.deepEqual({ status: answer.status, code: answer.body?.code, error: answer.body?.error }, { status: 402, code: "work_paused", error: paused }, route);
  }
  assert.equal((await computers.status(family.id)).state, "asleep", "nothing woke it");
  // One awake already stays usable, for the work running on it.
  await computers.wake(plans.id);
  const taken = await ask(routes, "POST", "/computer/take-over", asAnna(plans.id));
  assert.deepEqual([taken.status, taken.body.control?.userId], [200, anna]);
});


test("a file outside the chat's folders, another chat's, a bot's the chat lacks or a path out of its folder, is refused, and nothing opens on the computer", async (context) => {
  const { records, computers, files } = await startComputers(context);
  const { homeId, anna, bots, family, plans } = await rossiHome(context);
  const opened = [];
  const open = async (computerId, virtualPath) => {
    opened.push(virtualPath);
    return { opened: virtualPath };
  };
  const routes = registeredRoutes((http) => registerRoutes(http, { computer: { ...computers, open }, files, records, streams: new Set(), meter: { pausedMessage: async () => null } }));
  const { store } = files;
  await store.write(store.placeFor({ homeId, chatId: plans.id, chatKind: "private" }), "/files/chat/plans.docx", "Plans' own");
  await store.write(store.botPlace({ homeId, botId: bots.Tripbot }), "/files/bot/tripbot.docx", "Tripbot's own");
  await store.write(store.placeFor({ homeId, chatId: family.id, chatKind: "public" }), "/files/chat/family.docx", "Family's own");
  const openOnFamily = (path) => ask(routes, "POST", "/computer/open", { homeId, userId: anna, chatId: family.id, manages: true, body: { path } });

  const gone = { status: 404, code: "files_file_gone" };
  const outside = { status: 400, code: "files_path_outside" };
  for (const [path, refused] of [
    ["/files/chat/plans.docx", gone],
    ["/files/bot/tripbot.docx", outside],
    [`/files/chat/../../${plans.id}/plans.docx`, outside],
    [`/files/chat/../../../chats/${plans.id}/plans.docx`, outside],
    ["/etc/passwd", outside],
    ["", outside]
  ]) {
    const answer = await openOnFamily(path);
    assert.deepEqual({ status: answer.status, code: answer.body?.code }, refused, path);
  }
  assert.deepEqual(opened, [], "nothing opened on the computer");
  // The chat's own file opens: the refusals above are the paths', not the route's.
  assert.deepEqual(await openOnFamily("/files/chat/family.docx"), { status: 200, body: { opened: "/files/chat/family.docx" } });
  assert.deepEqual(opened, ["/files/chat/family.docx"]);
});

// Handing a public room's computer back is for its people too, or for whoever has control (D-74 amended 2026-12-23,
// second amendment): someone who only reads the room can't take it from one of its people.
test("someone who reads a public room without joining it can't hand its computer back from one of its people, and whoever has control can", async (context) => {
  const { computers, routes } = await startComputers(context);
  const { homeId, anna, carla, family } = await rossiHome(context);
  const as = (userId) => ({ homeId, userId, chatId: family.id });
  await ask(routes, "POST", "/computer/take-over", as(anna));
  assert.deepEqual(await ask(routes, "POST", "/computer/hand-back", as(carla)), {
    status: 403, body: { error: "Join this room to use its computer.", code: "bots_chat_join_first" }
  });
  assert.equal((await computers.status(family.id)).control?.userId, anna, "Anna still has control");
  const back = await ask(routes, "POST", "/computer/hand-back", as(anna));
  assert.deepEqual({ status: back.status, control: back.body.control }, { status: 200, control: null });
  // Carla joins, takes over and leaves the room: she can still hand back what she has.
  await knex("chat_people").insert({ conversation_id: family.id, workspace_id: homeId, user_id: carla });
  await ask(routes, "POST", "/computer/take-over", as(carla));
  await knex("chat_people").where({ conversation_id: family.id, user_id: carla }).delete();
  const hers = await ask(routes, "POST", "/computer/hand-back", as(carla));
  assert.deepEqual({ status: hers.status, control: hers.body.control }, { status: 200, control: null });
});
