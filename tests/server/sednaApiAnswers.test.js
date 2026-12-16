import assert from "node:assert/strict";
import test from "node:test";
import { SednaUncertainError, downloadDocument, feedSince, readMessage, recentMessages } from "../../packages/bots/src/server/sednaApi.js";
import { createContact, createDraft, createJob, sendMessage, tagMessage } from "../../packages/bots/src/server/sednaChanges.js";

// What Mercbot makes of Sedna's answers (sednaApi.js, sednaChanges.js, D-93, D-94, D-225): no answer at all, a refusal
// of the credentials' permissions, nothing with that id, several tags for a name, a download link that isn't Sedna's
// own or a file past 25 MB, mail from before a date, a draft saved without its id, a job reference that exists outside
// the person's teams, and a contact with no name. Sedna is a stand-in at the account key's fetch, the edge every request
// goes through (connectedApps.js AppKey): it answers each request as `answer` says and keeps it. Nothing reaches a network.

const API = "https://acme.sednanetwork.com/platform/2019-01-01";
const PAT = { id: "201", name: "Pat Doe", teams: [{ id: "11", name: "Chartering" }] };
const CHARTERING = PAT.teams[0];
const MESSAGE = { to: [{ email: "kim@brokers.example" }], subject: "Laycan", html: "<p>Hi</p>" };
const FILE = { name: "recap.pdf", bytes: Buffer.from("Recap") };

/**
 * Sedna as `answer(method, path, url)` says, for each request through the access's key; `path` is below the API's
 * address. Each request is kept as "METHOD path" (a link outside the API by its whole address).
 */
function sednaAt(answer) {
  const requests = [];
  const access = {
    api: API,
    key: {
      token: "stand-in-key",
      fetch: async (url, init = {}) => {
        const address = new URL(url);
        const method = init.method || "GET";
        const path = address.href.startsWith(API) ? address.pathname.slice(new URL(API).pathname.length) : address.href;
        requests.push(`${method} ${path}`);
        return answer(method, path, address);
      }
    }
  };
  return { access, requests, writes: () => requests.filter((request) => !request.startsWith("GET ")) };
}

const json = (body, status = 200) => Response.json(body, { status });
const teamsOf = (...ids) => ({ team: { data: ids.map((id) => ({ id, type: "team" })) } });
/** A message of Chartering's as Sedna answers one. */
const message = (id, attributes = {}) => ({ data: { id, type: "message", attributes: { subject: "Recap", ...attributes }, relationships: teamsOf("11") } });
const unanswered = () => {
  throw new TypeError("fetch failed");
};

test("a change Sedna never answered may have gone out: the person checks Sent, and it isn't tried again", async () => {
  const sedna = sednaAt(unanswered);
  const error = await sendMessage(sedna.access, PAT, CHARTERING, MESSAGE).then(() => null, (failed) => failed);
  assert.ok(error instanceof SednaUncertainError);
  assert.equal(error.message, "Sedna didn't answer, so it isn't known whether the change was made. Say so plainly: the person checks in Sedna " +
    "(Sent, or the message itself) before anything is tried again. Don't try again by yourself.");
  assert.equal(error.person, "Sedna didn't answer in time. It may still have gone out, so check Sent in Sedna before you press Send again.");
  assert.deepEqual(sedna.requests, ["POST /message/send"], "sent once, never again");
});

test("a read Sedna never answered says to try again in a few minutes", async () => {
  const sedna = sednaAt(unanswered);
  const error = await readMessage(sedna.access, PAT, "1001").then(() => null, (failed) => failed);
  assert.equal(error instanceof SednaUncertainError, false, "a read changed nothing");
  assert.equal(error.message, "Sedna didn't answer. Try again in a few minutes.");
  assert.deepEqual(sedna.requests, ["GET /message/1001"]);
});

test("a change the credentials may not make names the permissions an admin adds", async () => {
  const sedna = sednaAt(() => json({ errors: [{ status: "403", title: "Forbidden" }] }, 403));
  await assert.rejects(createContact(sedna.access, PAT, CHARTERING, { firstName: "Kim" }), {
    message: "Sedna's API credentials don't have the permission for that change. An admin of the Sedna organisation can add it " +
      "(MESSAGE_WRITE for messages, CONTACT_WRITE for contacts) to the credentials."
  });
  assert.deepEqual(sedna.requests, ["POST /contact"]);
});

test("a read the credentials may not make says an admin can add the permission", async () => {
  const sedna = sednaAt(() => json({ errors: [{ status: "403", title: "Forbidden" }] }, 403));
  await assert.rejects(readMessage(sedna.access, PAT, "1001"), {
    message: "Sedna's API credentials don't have the permission for that read. An admin of the Sedna organisation can add it to the credentials."
  });
});

test("a read of an id Sedna has nothing for says so", async () => {
  const sedna = sednaAt(() => json({ errors: [{ status: "404", title: "Not found" }] }, 404));
  await assert.rejects(readMessage(sedna.access, PAT, "1001"), { message: "Sedna has nothing with that id, or these credentials can't see it." });
});

test("a tag named that several of the person's tags match is asked about, and nothing is changed", async () => {
  const sedna = sednaAt((method, path) => {
    if (path === "/message/1001") return json(message("1001"));
    // Fix A is Chartering's, Fix B everyone's: both the person's to see.
    if (path === "/category-tag") {
      return json({ data: [
        { id: "301", type: "category-tag", attributes: { name: "Fix A" }, relationships: teamsOf("11") },
        { id: "302", type: "category-tag", attributes: { name: "Fix B" }, relationships: teamsOf() }
      ] });
    }
    throw new Error(`The stand-in Sedna doesn't answer ${method} ${path}.`);
  });
  await assert.rejects(tagMessage(sedna.access, PAT, "1001", "Fix"), {
    message: "Several Sedna tags match Fix: Fix A (301); Fix B (302). Ask which with ask_with_options."
  });
  assert.deepEqual(sedna.writes(), []);
});

test("an attachment's download link that isn't https is never followed", async () => {
  const sedna = sednaAt(() => new Response(null, { status: 307, headers: { location: "http://files.elsewhere.example/recap.pdf" } }));
  await assert.rejects(downloadDocument(sedna.access, { id: "9", name: "recap.pdf" }), { message: "Sedna didn't give a download link for recap.pdf." });
  assert.deepEqual(sedna.requests, ["GET /download/document/9"], "the link itself is never fetched");
});

test("an attachment past 25 MB is refused as it streams, even when its length isn't said", async () => {
  const MB = 1024 * 1024;
  // Its bytes a megabyte at a time, with no content-length; `extra` more past 25 MB.
  const streamed = (extra) => new ReadableStream({
    start(controller) {
      for (let count = 0; count < 25; count += 1) controller.enqueue(new Uint8Array(MB));
      if (extra) controller.enqueue(new Uint8Array(extra));
      controller.close();
    }
  });
  let extra = 1;
  const sedna = sednaAt(() => {
    const response = new Response(streamed(extra));
    assert.equal(response.headers.get("content-length"), null);
    return response;
  });
  await assert.rejects(downloadDocument(sedna.access, { id: "9", name: "recap.pdf" }), { message: "recap.pdf is bigger than 25 MB, so it wasn't saved." });
  // 25 MB itself is taken whole.
  extra = 0;
  assert.equal((await downloadDocument(sedna.access, { id: "9", name: "recap.pdf" })).length, 25 * MB);
});

test("recent mail asked since a moment leaves out what came before it", async () => {
  const received = { 1001: "2026-12-01T09:00:00Z", 1002: "2026-12-01T15:00:00Z" };
  const event = (id, messageId) => ({
    id,
    type: "event",
    attributes: { eventType: "event.message.received", time: received[messageId] },
    relationships: { message: { data: { id: messageId, type: "message" } } }
  });
  const sedna = sednaAt((method, path) => {
    if (path === "/event/latest") return json({ data: [event("71", "1001"), event("72", "1002")] });
    const id = /^\/message\/(\d+)$/u.exec(path)?.[1];
    if (id) return json(message(id, { subject: `Mail ${id}`, receivedAt: received[id] }));
    throw new Error(`The stand-in Sedna doesn't answer ${method} ${path}.`);
  });
  const since = await recentMessages(sedna.access, PAT, null, { since: "2026-12-01T12:00:00Z" });
  assert.deepEqual(since.messages.map((entry) => [entry.id, entry.received]), [["1002", "2026-12-01T15:00:00Z"]]);
  const all = await recentMessages(sedna.access, PAT, null, {});
  assert.deepEqual(all.messages.map((entry) => entry.id), ["1002", "1001"], "without since, both, newest first");
});

// Sedna's newest page can't be read back once left, so the first read of the feed hands its newest messages within a
// run's limits (10 handed, 30 opened), and the older ones on it are from before watching started, as older mail is.
test("the first read of the feed opens and hands a run's worth of the newest page's mail, its newest, and goes on after the page", async () => {
  const minute = (at) => new Date(Date.UTC(2026, 11, 1, 9, at)).toISOString();
  const events = Array.from({ length: 30 }, (_, at) => ({
    id: String(100 + at),
    type: "event",
    attributes: { eventType: "event.message.received", time: minute(at) },
    relationships: { message: { data: { id: String(1000 + at), type: "message" } } }
  }));
  const sedna = sednaAt((method, path) => {
    if (path === "/event/latest") return json({ data: events, links: { next: `${API}/event?page%5Bcursor%5D=after-129` } });
    const id = /^\/message\/(\d+)$/u.exec(path)?.[1];
    if (id) return json(message(id, { subject: `Mail ${id}`, receivedAt: minute(Number(id) - 1000) }));
    throw new Error(`The stand-in Sedna doesn't answer ${method} ${path}.`);
  });
  const read = await feedSince(sedna.access, PAT, null);
  const newest = Array.from({ length: 10 }, (_, at) => String(1020 + at));
  assert.deepEqual(read.messages.map((entry) => entry.id), newest, "the newest 10, oldest first");
  assert.deepEqual(sedna.requests, ["GET /event/latest", ...[...newest].reverse().map((id) => `GET /message/${id}`)], "only those opened");
  assert.deepEqual([read.more, read.position], [false, { cursor: "after-129", seen: events.map((event) => event.id) }]);
});

test("a draft Sedna saved without saying its id gets no attachments, and is said to be in Drafts", async () => {
  const sedna = sednaAt((method, path) => {
    if (method === "POST" && path === "/message") return json({});
    throw new Error(`The stand-in Sedna doesn't answer ${method} ${path}.`);
  });
  const error = await createDraft(sedna.access, PAT, CHARTERING, MESSAGE, [FILE]).then(() => null, (failed) => failed);
  assert.ok(error instanceof SednaUncertainError);
  assert.equal(error.message, "Sedna saved the draft but didn't say its id, so its attachments weren't added. It's in the person's Sedna Drafts: they add them there.");
  assert.deepEqual(sedna.writes(), ["POST /message"], "no attachment is added to a draft whose id isn't known");
});

test("a message with attachments Sedna saved as a draft without its id isn't sent, and the person finishes it in Drafts", async () => {
  const sedna = sednaAt((method, path) => {
    if (method === "POST" && path === "/message") return json({});
    throw new Error(`The stand-in Sedna doesn't answer ${method} ${path}.`);
  });
  const error = await sendMessage(sedna.access, PAT, CHARTERING, MESSAGE, [FILE]).then(() => null, (failed) => failed);
  assert.ok(error instanceof SednaUncertainError);
  assert.equal(error.message, "Sedna saved a draft but didn't say its id, so the attachments weren't added and it wasn't sent. It's in the person's Sedna Drafts: they finish it there.");
  assert.equal(error.person, "Sedna saved it as a draft without its attachments. Finish it in your Sedna Drafts.");
  assert.deepEqual(sedna.writes(), ["POST /message"], "nothing added, nothing sent");
});

test("a job reference whose name another team has already is refused, and nothing is made", async () => {
  const sedna = sednaAt((method, path) => {
    if (method === "POST" && path === "/job-reference") return json({ errors: [{ status: "409", detail: "Name already in use" }] }, 409);
    // The one called that is Operations' (team 12), not Pat's.
    if (path === "/job-reference") return json({ data: [{ id: "402", type: "job-reference", attributes: { name: "VOY-202" }, relationships: teamsOf("12") }] });
    throw new Error(`The stand-in Sedna doesn't answer ${method} ${path}.`);
  });
  await assert.rejects(createJob(sedna.access, PAT, CHARTERING, { name: "VOY-202" }), {
    message: "A job reference called VOY-202 already exists in Sedna, outside the person's teams. Nothing was made."
  });
  assert.deepEqual(sedna.writes(), ["POST /job-reference"]);
});

test("a contact with neither a name nor a company is refused before Sedna is asked", async () => {
  const sedna = sednaAt((method, path) => {
    throw new Error(`The stand-in Sedna doesn't answer ${method} ${path}.`);
  });
  await assert.rejects(createContact(sedna.access, PAT, CHARTERING, { emails: "kim@brokers.example", title: "Broker" }), {
    message: "Give the contact's name or company."
  });
  assert.deepEqual(sedna.requests, []);
});
