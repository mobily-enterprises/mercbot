import assert from "node:assert/strict";
import test from "node:test";
import { templateTables } from "../../packages/apps/src/server/appCatalogue.js";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// Canary's scripts run in the sandbox as its own tests run them (scriptChecks.js), on its tables, with the mail and AI
// they ask answered here as the real interfaces answer (D-256): check_mail reading several Gmail inboxes, the one
// checked longest ago first, five pages a run in all, and never twice from a position that didn't move; draw_it asking
// for its picture into the email's Drawing, or saying the email is gone.
const pool = createScriptPool({ warm: 1, size: 1 });
test.after(() => pool.close());
const canary = __testables.TEMPLATES.find((template) => template.key === "canary");

/**
 * One run of Canary's `scriptKey` with `records`, `input` and `answer` answering its host calls by what each asks, on
 * 2026-11-29: what it returned, what it logged, and its record calls.
 */
async function run(scriptKey, { input = {}, records = {}, answer }) {
  const script = canary.scripts.find((entry) => entry.key === scriptKey);
  const calls = [];
  const answering = {
    run: (job) => pool.run({
      ...job,
      call: (group, operation, args) => {
        if (group === "records") calls.push({ operation, args });
        const answered = answer(group, operation, args);
        return answered === undefined ? job.call(group, operation, args) : answered;
      }
    })
  };
  const { runTests } = createScriptChecks({ pool: answering, ready: null });
  const [result] = await runTests({ ...script, tests: [{ name: "run", today: "2026-11-29", input, records }] }, templateTables(canary));
  if (result.error) throw new Error(`canary.${scriptKey}: ${result.error}`);
  return { value: result.got ?? null, logs: result.logs, calls };
}

const inbox = (account) => ({ provider: "Gmail", account, id: "INBOX", name: "INBOX" });
const kept = (account, position, checked) => ({ mailbox: `Gmail:${account}:INBOX`, name: account, position, checked });
/** Read mail only: `pages` pages from "h100" (the last answering "h200"), so a run keeps nothing and only its pages count. */
const readPages = (pages) => (position) => {
  const page = position === "h100" ? 0 : Number(/^h100\|p(\d+)$/u.exec(position)?.[1]);
  const last = page === pages - 1;
  return { messages: [{ id: `read-${position}`, subject: "Seen", unread: false }], position: last ? "h200" : `h100|p${page + 1}`, more: !last };
};

/** A check_mail run on `boxes`, each inbox's mail.arrived answered by `arrivals[account]`: what it asked and wrote. */
async function checkMail(boxes, rows, arrivals) {
  const asked = [];
  const { value, logs, calls } = await run("check_mail", {
    records: { canary_mailboxes: rows },
    answer: (group, operation, args) => {
      if (group === "mail" && operation === "mailboxes") return { mailboxes: boxes, problems: [] };
      if (group === "mail" && operation === "arrived") {
        asked.push(`${args[0].account} ${args[1]}`);
        return arrivals[args[0].account](String(args[1] ?? ""));
      }
      return undefined;
    }
  });
  const positions = calls.filter((call) => call.operation === "update").map((call) => [call.args[1], call.args[2].position]);
  return { value, logs, asked, positions };
}

test("Canary's check_mail reads the inbox checked longest ago first", async () => {
  const { value, asked, positions } = await checkMail(
    [inbox("ana@example.com"), inbox("bo@example.com")],
    [kept("ana@example.com", "h100", "2026-11-29T07:05:00.000Z"), kept("bo@example.com", "h100", "2026-11-29T06:05:00.000Z")],
    { "ana@example.com": readPages(1), "bo@example.com": readPages(1) }
  );
  assert.deepEqual(value, { kept: 0 });
  assert.deepEqual(asked, ["bo@example.com h100", "ana@example.com h100"]);
  assert.deepEqual(positions, [["2", "h200"], ["1", "h200"]]);
});

test("Canary's check_mail reads five pages a run in all, across its inboxes, the rest from where it stopped next run", async () => {
  const { asked, positions } = await checkMail(
    [inbox("ana@example.com"), inbox("bo@example.com")],
    [kept("ana@example.com", "h100", "2026-11-29T07:05:00.000Z"), kept("bo@example.com", "h100", "2026-11-29T06:05:00.000Z")],
    { "ana@example.com": readPages(3), "bo@example.com": readPages(4) }
  );
  assert.deepEqual(asked, ["bo@example.com h100", "bo@example.com h100|p1", "bo@example.com h100|p2", "bo@example.com h100|p3", "ana@example.com h100"]);
  assert.deepEqual(positions, [["2", "h200"], ["1", "h100|p1"]]);
});

test("Canary's check_mail reads a page once when Gmail says there's more but its position didn't move", async () => {
  const { asked, positions } = await checkMail(
    [inbox("ana@example.com")],
    [kept("ana@example.com", "h100", "2026-11-29T07:05:00.000Z")],
    { "ana@example.com": () => ({ messages: [], position: "h100", more: true }) }
  );
  assert.deepEqual(asked, ["ana@example.com h100"]);
  assert.deepEqual(positions, [["1", "h100"]]);
});

test("Canary's check_mail says in its log when Gmail forgot where an inbox was read up to", async () => {
  const { logs } = await checkMail(
    [inbox("ana@example.com")],
    [kept("ana@example.com", "h100", "2026-11-29T07:05:00.000Z")],
    { "ana@example.com": () => ({ messages: [], position: "h300", more: false, expired: true }) }
  );
  assert.deepEqual(logs, ["ana@example.com: Gmail forgot where this inbox was read up to, so it's read from now on."]);
});

/** A draw_it run for the email `id` of Canary's one email: what it returned and the pictures it asked for. */
async function drawIt(id) {
  const pictures = [];
  const { value } = await run("draw_it", {
    input: { id },
    records: { emails: [{ message_id: "m1", sender: "Bank", subject: "Card blocked", verdict: "URGENT: your card is blocked" }] },
    answer: (group, operation, args) => {
      if (group !== "ai" || operation !== "picture") return undefined;
      pictures.push(args[0]);
      return { queued: true };
    }
  });
  return { value, pictures };
}

test("Canary's Draw a canary asks for a picture of the email's subject into its Drawing", async () => {
  assert.deepEqual(await drawIt("1"), {
    value: { notify: "Drawing a canary for this email." },
    pictures: [{
      prompt: "A warm flat illustration of a small bright yellow canary standing guard on the corner of a paper envelope, soft cream background, simple shapes, no words or letters. The email's subject: Card blocked",
      into: { table: "emails", id: "1", field: "drawing" }
    }]
  });
});

test("Canary's Draw a canary for an email no longer there says so, and asks for no picture", async () => {
  assert.deepEqual(await drawIt("7"), { value: { notify: "That email is no longer there." }, pictures: [] });
});
