import { REASONING, generateOnce } from "@jskit-ai/agent/server";
import { refusalOf, sendingFixedStart } from "@local/account/meter";
import { isModelFailure, loggedFailure } from "./modelFailures.js";
import { BUILDING_OUTPUT_TOKENS } from "./building.js";

// The Builder's small coding loop (D-35, owner 2026-10-29: "happy for us to write a small agent
// loop"). Given a job in words, it asks the model for a script and its tests, runs the tests in the
// Apps sandbox, feeds the failures back, and stops when they pass (the script is saved) or after
// five rounds or 10 minutes, or at once when the model call itself fails (nothing is saved; the last
// failures come back). Each round is kept for the app's Logic tab. Model calls are metered like any other. Each round may
// write 128,000 tokens as the Builder's steps may (D-324, amended 21 Dec 2026): at 32,000 a script's JSON was cut off and
// written again, and one round could pass the old 90 seconds.
const ROUNDS = 5;
const TOTAL_MS = 10 * 60 * 1000;

export const SCRIPT_GUIDE =
  `Scripts run in a sandbox (QuickJS): plain modern JavaScript, no require/import, no timers, no fetch, no process.
Define \`async ` +
  `function main(input)\` (a function script: a plain, synchronous \`function main(arg1, arg2, …)\`, pure: no records, no ` +
  `web).
Only JSON goes in and out. Limits per run: 1 s of running time, 32 MB, 50 record calls, 5 web calls; a job has 5 s, 200 record calls and 60 s in all; a rule has half a second, 16 MB and 20 record reads, no writes, web calls or connected accounts (it runs on every save, so keep it quick). A run's record changes are all or nothing: if it throws or fails, none of its writes stay (nor ai work it queued), so a script can throw to undo what it did; web calls and connected accounts' changes aren't undone.
Record functions ` +
  `(not in functions; rules only read):
- await records.list(table, { where: "=formula over the table's fields, values in params", ` +
  `params: { name: value }, sort: "field" | "-field", limit: up to 100, page: 1, titles?: true }) → [{ id, field: value, … }]; ` +
  `a where matches records by id with ==, != or in ("=id in params.ids", at most 100 ids; params may hold a list of texts); ` +
  `titles: true adds titles: { linkField: the linked record's title } to each record, read once per linked table
- await ` +
  `records.get(table, id, { titles?: true }) → record or null
- await records.totals(table, { groupBy: "field", sum: "field" | avg: "field", where, ` +
  `params, all: true | page: 1 }) → with all: true every group, [{ key, count, total? }], the largest first (the most ` +
  `records when it counts; ties by the group), a record call for each 100 groups; with page, that page's 100 as ` +
  `{ totals, capped, next } (capped: more groups follow; next: the page with them, else null). Each call says all or ` +
  `page, or the script isn't saved
- await records.query({ from: table, groupBy: "field", every: { date: "a date field", amount?: "a number field" }, where, ` +
  `params, titles?: true }) → { groups: [{ key, count, last, perDay, usualDays, lastsDays, dueOn, title? }], capped }: how often each group runs ` +
  `out, worked out in the database (perDay: the amounts before the last day over the days from the first to the last; ` +
  `usualDays a unit lasts; lastsDays the last day's amount lasts; dueOn "YYYY-MM-DD"; null with fewer than two days), the ` +
  `soonest due first, at most 100 (capped: there were more); only the tables this app's screens or rules use, and it only reads
- await route.order(stops) → the stops [{ key, area, areaOrder, distance }] in walking order: by areaOrder, then the ` +
  `farthest from the exit (distance) first, stops without areaOrder last in their order
- today() → "YYYY-MM-DD": today's date in the home's time zone (BotApp Center → Look), the day screens' today() is, whatever runs ` +
  `the script (a button, a screen, a job, a bot's app_call); use it, never new Date(), for "today" (a function script has ` +
  `none: its formula passes today() in). A test gives its day as today: "2026-11-29" (else the day in UTC as it runs).
- homeDay(value) → "YYYY-MM-DD": the day a date and time ("2026-12-01T20:30:00.000Z") falls on in the home's time zone, ` +
  `a date as it is, "" for none (homeDay() alone is today()); a date and time is kept in UTC, so never take its day ` +
  `with .slice(0, 10). In a test it's UTC's day.
- await records.create(table, { field: value }) → record; await records.update(table, id, ` +
  `{ field: value }) → record; await records.markObsolete(table, id)
- await records.createMany(table, [{ field: value }, …]) → records; await records.updateMany(table, [{ id, values: ` +
  `{ field: value } }, …]) → records; await records.markObsoleteMany(table, [id, …]): many records of one table in one ` +
  `call, at most 100, each checked as one alone would be, all or none (one refused writes none of them); each record ` +
  `counts as one of the run's record calls. Use them for a list's records rather than a call each.
Records are by field name: links are the linked record's id, ` +
  `money is whole cents, dates are "YYYY-MM-DD", empty is null.
- await web.fetch(url, { method, headers, body }) → { status, ok, ` +
  `headers, text, json }: only https addresses on the home's allowed list; the server adds any secret headers.
- await connected.actions() → [{ app, action, name }] and await connected.run(app, action, input, account?) → the ` +
  `app's answer: the connected accounts (Gmail, Outlook, calendars, drives, GitHub, Sedna, …) this app's owners allowed, as the ` +
  `person the run is for (buttons and jobs only, never a screen's data, which runs as whoever opens the screen; at most ` +
  `5 calls a run). Only a button changes anything (drafts, sending, events, files); a job only reads. A change the person's approval rules ask about ` +
  `isn't made yet: the answer is { status: "waiting_for_approval" } and the person is asked to confirm it; one made is ` +
  `{ status: "done", result }. A refusal (the app said no, it isn't connected or allowed) throws, its reason the error's ` +
  `message; a test answers one with { "error": "the reason" }. Gmail's and ` +
  `Outlook's mail_drafts.create and update also take attach: [{ table, id, field }] (up to 3 files of records, 3 MB each).
- await mail.mailboxes() → { mailboxes: [{ provider, account, id, name }], problems }: the home's Gmail, Outlook, Email (any provider) and Sedna ` +
  `mailboxes this app may use; await mail.arrived(mailbox, position) → { messages: [{ id, threadId, from, to, subject, ` +
  `received, snippet, unread }], position, more }: what came in after position (none: starts now, with nothing), oldest ` +
  `first; keep the answer's position in the app's own records and give it next time (a job checking every 15min); ` +
  `await mail.read(mailbox, id) → { from, to, cc, subject, date, text }; await mail.draft(mailbox, { to: [addresses], ` +
  `cc, subject, text }) → a saved draft, never sent (a button only). Buttons and jobs only, the mail apps the owners ` +
  `allowed; nothing of the mail is kept unless the script writes it to records. A test gives them as mail: { arrived: answer, … }.
- await people.me() → { id, name, role } (buttons, screens' data and jobs: the person pressing, opening or the job's ` +
  `person; null for a public app's visitor). A test gives it as me: { id, name, role }.
- await ai.bots() → [{ name, isMain }]; await ai.work({ bot: "default" | "a bot's name", task, items: [{ record: { table, id }, ` +
  `text }], into: "a text field" }) → { batch, queued, bot }: the bot ("default" is the app's own bot when it came with one, else the home's main one) answers every item ` +
  `later, in one session, writing each answer into that field of its record; await ai.picture({ prompt, into: { table, id, ` +
  `field } }) → { picture }: a picture made later into that record's file or picture field. Buttons and jobs only, when ` +
  `the app's owners allowed bots and pictures; per run 1 ai.work (100 items of 8,000 characters, a task of 2,000; 3 batches ` +
  `of an app at once) and 5 ai.picture. A screen shows the answers once they're in its records.
- await notify.member({ to: "owners" | a person's id | [ids], text }) and await notify.email({ to: address | [addresses], ` +
  `subject, text }) (jobs only): a notice from the home's main bot in their chat with it ("From <app>: <text>"), or an email ` +
  `from the mailbox the app's owners chose; only when they switched it on for the app, within its daily limit, else an ` +
  `error says so. A test gives them as notify: { member: answer, email: answer }.
- await chat.tell(personId, text) → { told: true } (buttons and jobs): the app's bot (its own, else the home's main one) ` +
  `tells that person of the home text (1 to 2,000 characters) in their own chat with it inside the app, which they can ` +
  `answer there ("Your course is ready", "Lesson 4 is ready"); at most 20 a day to one person from one app; never for a ` +
  `public app's visitors; a draft's preview only says what it would tell. A job names whose record it's about (the ` +
  `record's person field, or whose) as personId. A test ` +
  `gives it as chat: { tell: answer }.
- await docs.pdf({ template, record: { table, id }, into: "a file field" | { table, id, field }, name }) → { file: { name, ` +
  `size } }: the record as a PDF in a file field (buttons and jobs, 3 a run). The template is HTML (up to 20,000 ` +
  `characters) with {{field}} for the record's values, shown as screens show them, and {{lines:table:link:field,field}} ` +
  `for a table of its line items. A test gives it as docs: { pdf: answer }.
- await docs.text({ record: { table, id }, field }) → { name, text, more }: the words of a record's file (text, Markdown, ` +
  `Word, spreadsheet, presentation or PDF; buttons and jobs, 3 a run), at most 1,000,000 characters, more when there were ` +
  `others; a file of another kind is an error saying so. A test gives it as docs: { text: answer }.
- await computer.run({ command, files, recordFiles, seconds, bring, keep }) → { exitCode, output, seconds, timedOut, files, kept }: ` +
  `runs command (bash, such as "python3 main.py" or "node main.js") in a fresh sandbox on the app's bot's computer (buttons ` +
  `and jobs; Python 3 with numpy, Node; offline unless the app's definition sets computer.internet: true), in a folder holding files ({ "main.py": "text" }), records' files ` +
  `(recordFiles: { "book.txt": { table, id, field } }) and the app's own files (its definition's computer.files), read-only. ` +
  `seconds: a button's 1 to 20, a job's 1 to 300 (default 10); output is what it printed (long output cut in the middle); ` +
  `bring: ["out.json"] reads small text files back into files; keep: { "model.json": { table, id, field } } puts a file it ` +
  `wrote on a record's file field. A button runs 3 a run, a job 10. Never for a public app's visitors: an app whose ` +
  `definition has a computer can't be public. Read records first, run, then write. A test gives it as ` +
  `computer: { run: answer }.
- A personal table (marked each person's own) needs nothing from you: a button's or screen's script reaches only the ` +
  `pressing person's records and what it adds is theirs; a job reaches everyone's only on the personal tables its code names ` +
  `in quotes ("expenses") or watches, and only an owner or admin may publish such a job. A job adding to a personal table ` +
  `sets whose (a person's id) on each record, or it's refused. A member's button, screen or rule script that reads a personal ` +
  `table can't, in that run, change a shared table or send what it read out (web.fetch, ai, mail, connected apps, ` +
  `calendars, addressBooks, computer.run with the internet on, chat.tell to anyone but the person using it): keep such a script to that table, or let an owner or admin publish it.
- A private table (kept to owners and admins, or to people chosen) is reached by a button's, screen's or rule's script ` +
  `only when both the person using it and whoever publishes the app may see it, so a member's app can't read one for an owner.
- console.log(…) ` +
  `lines are kept with the run.
What main returns, by kind:
- action (a button): { notify?: "text", go?: { screen, params }, ` +
  `openDialog?: "key", celebrate?: "words with confetti", keepDialog?: true (it was refused: its dialog stays open with ` +
  `what was typed, notify saying why) }
- source (a screen's data): a list of objects (a table's rows), [{ label, value }] (totals and charts), or ` +
  `one object
- rule (before a record is saved, or put away when its settings.on lists markObsolete; input { action: "create" | "update" | "markObsolete", record, previous, actor: ` +
  `{ type, id, name, role } }, role "owner" | "admin" | "member" for a person, else "bot", "script" or "visitor"; on ` +
  `markObsolete, record and previous are both the record as it is and a set is ignored; compare a person field with ` +
  `actor.id, so an approver is never the claimant): {} to accept, { ` +
  `refuse: "reason for the person" }, or { set: { field: value } } to fill fields in
- function: the value (number, text, yes/no, ` +
  `list or object)
- job (a timetable: input { at, every, timeZone }; a watch: input { changes: [{ action, by, changed, record }], more }): ` +
  `anything (kept in the run)
Tests: [{ name, input, expect }] or [{ name, input, expectError: "part of the message" }]; for a ` +
  `function, input is the list of arguments.
A test may give records: { table: [records] } (in-memory, ids "1", "2", … unless ` +
  `given), web: { "https://…exact url": answer JSON }, connected: { "app.action": answer JSON, "actions": [...] }, ai: ` +
  `{ "bots" | "work" | "picture": answer JSON }, docs: { "pdf" | "text": answer JSON } and computer: { "run": answer JSON }.
\`expect\` must equal main's result exactly (as JSON).`;

/**
 * The connected apps a button's or job's script may call, and whether it may use bots and pictures (D-136), as the
 * prompt names them; for a screen's data, that it has none (D-136, amended 2026-12-02); "" for the other kinds.
 */
async function connectedNoteFor(scripts, app, kind, call) {
  if (kind === "source") return "A screen's data can't use connected accounts or bots (it runs as whoever opens the screen), so don't use connected or ai.";
  if (!["action", "job"].includes(kind)) return "";
  const { allowed, guide } = await scripts.connectedGuide(app, call);
  const apps = guide
    ? `Connected accounts this app may use, by connected.run(app, action, input):\n${guide}`
    : "This app may use no connected accounts (its owners and admins allow them in its Logic tab), so don't use connected.";
  const ai = allowed.includes("ai")
    ? "This app may use bots and pictures (ai.*)."
    : "This app may not use bots and pictures (its owners and admins allow them in its Logic tab), so don't use ai.";
  return `${apps}\n${ai}`;
}

/** What a job may send by itself (D-137), as its app's owners and admins switched it on, for the prompt. */
function sendingNoteFor(app) {
  const sending = app?.sending || {};
  const notify = sending.notify ? "may notify members (notify.member)" : "may not notify members yet";
  const email = sending.email ? "may send email (notify.email)" : "may not send email yet";
  return `This app ${notify} and ${email}${sending.notify && sending.email ? "" : ": a home owner or admin switches it on in the app's Logic tab, so write the job to use it anyway if the job needs it, and say so"}; at most ${Number(sending.daily) || 50} of each a day.`;
}

/**
 * One round: the model's { summary, code, tests } as JSON. Its call is recorded as `script_writer`, in the turn and
 * chat of the Builder's work that asked for it (D-73).
 * @param {import("./types.js").ChatModel} model
 * @param {string} prompt
 * @param {import("@local/account/server/types").Meter} meter
 */
export async function writeScriptRound(model, prompt, meter) {
  // Writing code is building work, so it reasons (D-48). Its system text is the same in every home, so its rounds are
  // routed together under a key of their own (D-274).
  const text = await meter.track({ purpose: "script_writer" }, () => sendingFixedStart("script-writer", () => generateOnce({
    model,
    system:
      `You write small, correct scripts for Mercbot apps, with tests that check them.\n${SCRIPT_GUIDE}\nReply with JSON only: ` +
      `{"summary": "what it does, one sentence for people", "code": "…", "tests": [ … ]}. Between 2 and 8 tests, covering the ` +
      `normal case and the edge cases the job mentions.`,
    messages: [{ role: "user", content: prompt }],
    reasoning: REASONING.on,
    maxOutputTokens: BUILDING_OUTPUT_TOKENS
  })));
  return JSON.parse(String(text || "").replace(/^\s*```(?:json)?|```\s*$/gu, "").trim());
}

/** Why the model's call didn't answer, for the Logic tab: a refusal's own words, else plain ones, the error's in the log. */
function couldntAnswer(key, error) {
  const refusal = refusalOf(error);
  if (refusal) return refusal.message;
  console.warn(`Writing the script ${key}: ${loggedFailure(error)}`);
  return isModelFailure(error) ? "The AI provider didn't answer just now." : "Something went wrong on Mercbot's side.";
}

const describeTables = (tables) =>
  tables
    .filter((table) => !table.obsolete)
    .map(
      (table) =>
        `${table.key}${table.fields.some((field) => !field.obsolete && field.options?.owner === true) ? " (each person's own: a button's script reaches only the pressing person's records; a job's reaches everyone's and sets whose on each it adds)" : ""}: ${table.fields
          .filter((field) => !field.obsolete)
          .map(
            (field) =>
              `${field.key} (${field.type}` +
              `${field.options?.choices ? `: ${field.options.choices.join("/")}` : ""}` +
              `${field.options?.target ? ` → ${field.options.target}` : ""})`
          )
          .join(", ")}`
    )
    .join("\n");

export async function writeScript({
  scripts,
  registry,
  call,
  actor,
  app,
  key,
  kind,
  settings = {},
  job,
  examples = "",
  model,
  now = Date.now
}) {
  const started = now();
  const tables = await registry.loadTables(call);
  const appRow = await scripts.appOf(app, call);
  // The key, kind and settings come from the Builder: the model can't fix those, so check them first.
  const { errors } = scripts.checkScript({ key, kind, settings, summary: "-", code: "function main() {}", tests: [{}] }, tables);
  if (errors.length) return { status: "not saved", rounds: 0, failures: errors };
  // The connected apps this kind of script may call, with each action's inputs, or why it may call none; and for a job,
  // what the app may send by itself (D-137).
  const connectedNote = [await connectedNoteFor(scripts, app, kind, call), kind === "job" ? sendingNoteFor(appRow) : ""].filter(Boolean).join("\n");
  let failures = null;
  let last = null;
  // Why the last round's answer wasn't usable JSON, which the next round is told, as it has no draft to fix.
  let notJson = "";
  let rounds = 0;
  for (let round = 1; round <= ROUNDS; round += 1) {
    if (now() - started > TOTAL_MS) {
      failures = [...(failures || []), { error: "stopped: the 10-minute limit for writing a script was reached" }];
      break;
    }
    rounds = round;
    const prompt = [
      `Kind: ${kind}. Key: ${key}.${Object.keys(settings).length ? ` Settings: ${JSON.stringify(settings)}.` : ""}`,
      `The job: ${job}`,
      examples ? `Examples from the Builder:\n${examples}` : "",
      `Tables of this home (names and types only):\n${describeTables(tables)}`,
      connectedNote,
      notJson ? `Your last answer wasn't usable JSON (${notJson}): reply with the JSON object only.` : "",
      last && !notJson
        ? `Your previous attempt:\n${JSON.stringify(last)}\nIt failed:\n${JSON.stringify(failures)}\nFix the code and reply with ` +
          `the whole script again. Change a test only when its expected result contradicts the job; never weaken a test (fewer ` +
          `records, a different expected value) just to make it pass.`
        : ""
    ]
      .filter(Boolean)
      .join("\n\n");
    let draft;
    try {
      draft = await model(prompt);
    } catch (error) {
      // An answer that isn't JSON is the model's to fix, so the next round tries again; a call that failed is said as
      // such, not as bad JSON, and ends the loop: the next round's call would fail the same way.
      // The provider's own words ("Incorrect API key provided: sk-…", its status) and any other failure's on Mercbot's
      // side go to the log, never to the app's Logic tab, which people read, nor to the Builder; a refusal of the work
      // (the meter's, D-73) is for the person, in its own words.
      const unusable = error instanceof SyntaxError;
      const said = unusable ? "" : couldntAnswer(key, error);
      failures = [{
        error: unusable
          ? `the model's answer wasn't usable JSON: ${error.message}`
          : `the model couldn't answer: ${said} Stopped after this round, as another would fail the same way: try writing it again later.`
      }];
      await scripts.recordRound(appRow.id, key, round, { passed: 0, failed: 1, failures }, call);
      notJson = unusable ? error.message : "";
      if (unusable) continue;
      break;
    }
    notJson = "";
    last = { summary: draft?.summary, code: draft?.code, tests: draft?.tests };
    const input = {
      key,
      kind,
      settings,
      summary: String(draft?.summary || ""),
      code: String(draft?.code || ""),
      tests: Array.isArray(draft?.tests) ? draft.tests : []
    };
    const checked = await scripts.test(input, call);
    const failed = checked.errors.length ? checked.errors : checked.results.filter((result) => !result.passed);
    await scripts.recordRound(appRow.id, key, round, {
      passed: checked.results.filter((result) => result.passed).length,
      failed: failed.length,
      failures: failed.slice(0, 10)
    }, call);
    if (!failed.length) {
      const saved = await scripts.save(actor, app, input, call);
      if (!saved.errors.length) {
        return {
          status: "saved",
          rounds: round,
          script: {
            key: saved.script.key,
            kind: saved.script.kind,
            summary: saved.script.summary,
            version: saved.script.version,
            tests: input.tests.length
          }
        };
      }
      failures = saved.errors;
      continue;
    }
    failures = failed.slice(0, 10);
  }
  return { status: "not saved", rounds, failures, last };
}
