import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { buildSednaTools } from "../../packages/bots/src/server/sednaTools.js";
import { appKey } from "../support/appKey.mjs";

// The Sedna tools' own checks (sednaTools.js), each answered in words before anything reaches approvals or a card, and
// the notes each read hands the bot. Sedna is a stand-in answering by path (`routes`); what the tool hands on to
// approvals is captured (`asked`), so a check that lets a change through is seen.
const API = "https://acme.sednanetwork.com/platform/2019-01-01";
const PAT = { id: "201", name: "Pat Doe", email: "pat@acme.example", teams: [{ id: "11", name: "Chartering" }] };
const NOW = Date.parse("2026-11-19T09:00:00Z");

const message = (id, extra = {}) => ({
  id,
  type: "message",
  attributes: { subject: `Subject ${id}`, fromName: "Kim Broker", fromEmail: "kim@brokers.example", receivedAt: "2026-11-19T08:00:00Z", ...extra },
  relationships: { team: { data: [{ id: "11", type: "team" }] } }
});
const DRAFT = { ...message("1004", { subject: "Laycan" }), relationships: { team: { data: [{ id: "11", type: "team" }] }, sender: { data: { id: "201", type: "user" } } } };
const event = (id, msg, time = "2026-11-19T08:00:00Z") => ({ id, attributes: { eventType: "event.message.received", time }, relationships: { message: { data: { id: msg } } } });

/** Sedna's API: `routes(method, path, url)` answers [status, body], or nothing for a 404. */
function fakeSedna(context, routes) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const address = new URL(String(url));
    const method = options.method || "GET";
    const path = address.pathname.slice(new URL(API).pathname.length);
    calls.push(`${method} ${path}`);
    const [status, body] = routes(method, path, address) || [404, { errors: [{ status: "404" }] }];
    return new Response(JSON.stringify(body), { status });
  };
  context.after(() => { globalThis.fetch = original; });
  return calls;
}

function tools({ routineRun = false, routineFeed = null, guide = "", keepPlace = null, files = null, keep = null } = {}) {
  const paced = appKey("9", { app: "Sedna", now: () => NOW });
  const places = new Map();
  const keeps = [];
  const integrations = {
    reachableAccounts: async () => [{ id: "9", pluginId: "sedna", name: "", label: "Acme Shipping", status: "connected", home: true }],
    connections: {
      accessToken: async () => ({ accessToken: "key-1", api: API, fetch: paced.fetch }),
      appPerson: async () => ({ person: PAT, via: "email" }),
      feedPosition: async () => places.get("9") || null,
      keepFeedPosition: async (_id, position) => {
        keeps.push(position);
        if (keepPlace) return keepPlace();
        places.set("9", { position, readAt: new Date().toISOString() });
        return true;
      }
    }
  };
  const asked = [];
  const after = [];
  const built = buildSednaTools({
    appFor: () => ({ integrations, call: {} }),
    attempt: async (id, args) => {
      asked.push({ id, args });
      return { status: "done" };
    },
    attempted: [],
    files: files || { store: { existingFile: async (_place, path) => ({ real: path, stat: { size: 100 } }) } },
    place: {},
    keep: keep || (async (path) => path),
    after,
    removed: [],
    failed: (error) => ({ error: error.message }),
    statusLine: z.string().optional(),
    inTime: (work) => work,
    untrustedMail: (text) => text,
    guide,
    routineRun,
    routineFeed
  });
  return { ...built, asked, after, places, keeps };
}

const messages = (method, path) => {
  const id = path.match(/^\/message\/(\d+)$/u)?.[1];
  if (method === "GET" && id) return [200, { data: id === "1004" ? DRAFT : message(id) }];
  return null;
};

test("a draft card with no one to send it to, or no text, is refused in words and no card is posted", async (context) => {
  const calls = fakeSedna(context, messages);
  const { sednaDraft, after } = tools();
  assert.deepEqual(await sednaDraft.execute({ text: "Kim, the laycan works." }), { error: "Say who it's for in to, with their email addresses." });
  assert.deepEqual(await sednaDraft.execute({ to: "Kim", text: "Kim, the laycan works." }), { error: "Say who it's for in to, with their email addresses." }, "a name is no address");
  assert.deepEqual(await sednaDraft.execute({ to: "kim@brokers.example" }), { error: "Write the message in text." });
  assert.deepEqual(after, []);
  assert.deepEqual(calls, [], "Sedna isn't asked anything");
});

test("a draft card names more than 5 files as too many, before reading any of them", async (context) => {
  fakeSedna(context, messages);
  const read = [];
  const files = { store: { existingFile: async (_place, path) => (read.push(path), { real: path, stat: { size: 100 } }) } };
  const { sednaDraft, after } = tools({ files });
  const attach = ["1", "2", "3", "4", "5", "6"].map((n) => `/files/chat/file-${n}.txt`);
  assert.deepEqual(await sednaDraft.execute({ to: "kim@brokers.example", text: "Files", attach }), { error: "Attach 5 files at most to one Sedna message." });
  assert.deepEqual([read, after], [[], []]);
});

test("a routine's run writes up to 10 draft cards, each saying a routine never sends it, then says the rest wait", async (context) => {
  fakeSedna(context, messages);
  const { sednaDraft, after } = tools({ routineRun: true });
  for (let n = 0; n < 10; n += 1) {
    const shown = await sednaDraft.execute({ to: "kim@brokers.example", text: `Draft ${n}` });
    assert.equal(shown.note, "The draft card is below; nothing has been sent. In a short message say who it goes to, from which team, and that they " +
      "can press Send (or tell you to send it). It waits for the person: a routine never sends it.");
  }
  assert.deepEqual(await sednaDraft.execute({ to: "kim@brokers.example", text: "Draft 10" }), { error: "This run already wrote 10 drafts; the rest wait for the next run." });
  assert.equal(after.filter((card) => card.kind === "draft").length, 10);
});

test("a send or a saved draft without text or anyone to send it to is refused before approvals", async (context) => {
  const calls = fakeSedna(context, messages);
  const { sednaMail, asked } = tools();
  assert.deepEqual(await sednaMail.execute({ action: "send", to: "kim@brokers.example", personAsked: true }), { error: "Write the message in text." });
  assert.deepEqual(await sednaMail.execute({ action: "save_draft", text: "Hi", personAsked: true }), { error: "Say who it's for in to, with their email addresses." });
  assert.deepEqual([asked, calls], [[], []]);
});

test("a draft change without the draft's id, or an attach without files, is refused before approvals", async (context) => {
  fakeSedna(context, messages);
  const { sednaMail, asked } = tools();
  for (const action of ["update_draft", "send_draft", "attach"]) {
    assert.deepEqual(await sednaMail.execute({ action, text: "Hi", personAsked: true }), { error: "Give the draft's id." }, action);
  }
  assert.deepEqual(await sednaMail.execute({ action: "attach", id: "1004", personAsked: true }), { error: "Say which of your files to attach, in attach." });
  assert.deepEqual(asked, []);
});

test("a draft's change asks approvals for only what was given, naming the draft by its subject", async (context) => {
  fakeSedna(context, messages);
  const { sednaMail, asked } = tools();
  await sednaMail.execute({ action: "update_draft", id: "1004", text: "Kim, can owners do 5-7 Dec?", personAsked: true });
  await sednaMail.execute({ action: "update_draft", id: "1004", subject: "Laycan 5-7 Dec", to: "kim@brokers.example" });
  assert.deepEqual(asked, [
    { id: "sedna_mail.update_draft", args: { id: "1004", name: "Laycan", text: "Kim, can owners do 5-7 Dec?", personAsked: true } },
    { id: "sedna_mail.update_draft", args: { id: "1004", subject: "Laycan 5-7 Dec", to: "kim@brokers.example", personAsked: false } }
  ]);
});

test("a tag or job change that names none is refused, saying which to give", async (context) => {
  const calls = fakeSedna(context, messages);
  const { sednaSort, asked } = tools();
  assert.deepEqual(await sednaSort.execute({ action: "tag", id: "1001" }), { error: "Say which tag." });
  assert.deepEqual(await sednaSort.execute({ action: "untag", id: "1001" }), { error: "Say which tag." });
  assert.deepEqual(await sednaSort.execute({ action: "link_job", id: "1001", tag: "Fixtures" }), { error: "Say which job reference." });
  assert.deepEqual(await sednaSort.execute({ action: "unlink_job", id: "1001" }), { error: "Say which job reference." });
  assert.deepEqual(await sednaSort.execute({ action: "create_job", type: "voyage", personAsked: true }), { error: "Give the new job reference's name." });
  assert.deepEqual([asked, calls], [[], []]);
});

test("a routine's run never makes a job reference or changes a contact, even saying the person asked", async (context) => {
  fakeSedna(context, messages);
  const { sednaSort, sednaContacts, asked } = tools({ routineRun: true });
  assert.deepEqual(await sednaSort.execute({ action: "create_job", name: "VOY-303", personAsked: true }),
    { error: "A job reference is made only when the person asks for a new one in so many words. Offer it instead." });
  assert.deepEqual(await sednaContacts.execute({ action: "create", firstName: "Ana", personAsked: true }),
    { error: "Sedna's contacts are added or changed only when the person asks for exactly that. Offer it instead." });
  assert.deepEqual(asked, []);
});

test("the app's guidance goes with the first Sedna tool offered, once", () => {
  const offered = Object.values(tools({ guide: "Sedna's own guidance." })).filter((tool) => tool?.id?.startsWith?.("sedna"));
  const guided = offered.filter((tool) => tool.description.endsWith("\nSedna's own guidance."));
  assert.deepEqual(guided.map((tool) => tool.id), ["sedna_messages"]);
});

test("recent with nothing new since the person's place says so", async (context) => {
  fakeSedna(context, (method, path) => (path === "/event" ? [200, { data: [], links: {} }] : null));
  const { sednaMessages, places } = tools();
  places.set("9", { position: { cursor: "c1", seen: [] }, readAt: new Date().toISOString() });
  const read = await sednaMessages.execute({ action: "recent" });
  assert.deepEqual(read.result, { messages: [], more: false, note: "Nothing new since this person last asked." });
});

test("recent with more new mail than one read hands says to ask again, carrying on from there", async (context) => {
  const events = Array.from({ length: 12 }, (_, n) => event(`e${n}`, String(2001 + n), `2026-11-19T08:${String(n).padStart(2, "0")}:00Z`));
  fakeSedna(context, (method, path) => (path === "/event" ? [200, { data: events, links: {} }] : messages(method, path)));
  const { sednaMessages, places } = tools();
  places.set("9", { position: { cursor: "c1", seen: [] }, readAt: new Date().toISOString() });
  const read = await sednaMessages.execute({ action: "recent" });
  assert.deepEqual([read.result.messages.length, read.result.more], [10, true]);
  assert.equal(read.result.note, "There's more new mail than one read hands: say so; asking recent again carries on from here.");
});

test("recent read again while another reply keeps the person's place hands nothing twice, and gives up after three reads", async (context) => {
  const calls = fakeSedna(context, (method, path) => (path === "/event" ? [200, { data: [event("e1", "2001")], links: {} }] : messages(method, path)));
  const { sednaMessages, places, keeps } = tools({ keepPlace: () => false });
  places.set("9", { position: { cursor: "c1", seen: [] }, readAt: new Date().toISOString() });
  assert.deepEqual(await sednaMessages.execute({ action: "recent" }), { error: "Another reply is reading this person's recent mail just now: ask again in a moment." });
  assert.deepEqual([keeps.length, calls.filter((call) => call === "GET /event").length], [3, 3]);
});

test("save_all saves 10 files a call, leaves one over 25 MB unread, and says why each was left", async (context) => {
  const documents = [
    ...Array.from({ length: 11 }, (_, n) => ({ id: String(701 + n), attributes: { name: `doc-${n}.pdf`, size: 20 } })),
    { id: "799", attributes: { name: "huge.pdf", size: 26 * 1024 * 1024 } }
  ];
  // The big one is first, so it is left for its size, not for the call's count.
  documents.unshift(documents.pop());
  const calls = fakeSedna(context, (method, path) => {
    if (path === "/message/1001/document") return [200, { data: documents }];
    if (path.startsWith("/download/document/")) return [200, { pdf: path }];
    return messages(method, path);
  });
  const { sednaAttachments } = tools();
  const { result } = await sednaAttachments.execute({ action: "save_all", id: "1001" });
  assert.deepEqual(result.saved, Array.from({ length: 10 }, (_, n) => `/files/chat/Sedna/Subject 1001/doc-${n}.pdf`));
  assert.deepEqual(result.left, [
    { name: "huge.pdf", why: "over 25 MB" },
    { name: "doc-10.pdf", why: "past one call's 10 files or 60 MB: save it on its own" }
  ]);
  assert.equal(calls.includes("GET /download/document/799"), false, "the big one isn't downloaded");
  assert.equal(calls.includes("GET /download/document/711"), false, "nor the eleventh");
});

test("a routine's first look at Sedna's new mail starts watching then, and a later one says it read all since the last", async (context) => {
  fakeSedna(context, (method, path) => {
    if (path === "/event/latest") return [200, { data: [], links: {} }];
    if (path === "/event") return [200, { data: [], links: {} }];
    return messages(method, path);
  });
  const routine = { id: "4", createdAt: "2026-11-19T08:59:00Z", feeds: null };
  const first = tools({ routineRun: true, routineFeed: { routine, positions: new Map() } });
  const opened = await first.sednaInbox.execute({ action: "new" });
  assert.equal(opened.result.note, "The routine starts watching now: this run reads only what came in since it was made.");
  const positions = new Map([["sedna:9", { cursor: "c1", seen: [] }]]);
  const later = await tools({ routineRun: true, routineFeed: { routine, positions } }).sednaInbox.execute({ action: "new" });
  assert.equal(later.result.note, "That's all the new mail since the last run.");
});
