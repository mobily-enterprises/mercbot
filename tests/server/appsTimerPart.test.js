import assert from "node:assert/strict";
import test from "node:test";
import { checkApp, checkView } from "../../packages/apps/src/shared/check.js";
import { createTrial } from "../../packages/apps/src/server/trial.js";
import { phoneView } from "../../packages/apps/src/server/phoneView.js";
import { appGuide } from "../../packages/apps/src/shared/appGuide.js";

// A timer part (D-334): it counts up from a moment (`from`) or down to one (`to`), and holds still at `stop`, while the
// screen is open. The save check takes it and says what's wrong, a tryout tells what it shows now and whether it runs,
// its phone view as the platform draws it, and the app's guide as it is written. A screen saved before timers is
// checked as it was.
const view = (...content) => ({ content });
const messages = (problems) => problems.map((problem) => `${problem.path}: ${problem.message}`);
const sessions = {
  id: "t_sessions",
  key: "sessions",
  label: "Sessions",
  fields: [
    { id: "f_name", key: "name", label: "Name", type: "text" },
    { id: "f_started", key: "started", label: "Started", type: "datetime" },
    { id: "f_stopped", key: "stopped", label: "Stopped", type: "datetime" },
    { id: "f_minutes", key: "minutes", label: "Minutes", type: "number" }
  ]
};
const recordScreen = (...content) => ({
  home: "main",
  screens: { main: { params: { id: "string" }, data: { session: { record: "sessions", id: "=params.id" } }, content } }
});

test("a timer counting up from a record's moment, stopping at another, is accepted", () => {
  assert.deepEqual(checkApp(recordScreen({ type: "timer", label: "Cooking", from: "=data.session.started", stop: "=data.session.stopped" }), [sessions]), []);
});

test("a timer counting down to a moment written out is accepted", () => {
  assert.deepEqual(checkView(view({ type: "timer", label: "Until the party", to: "2026-12-24T18:00:00Z" }), []), []);
});

test("a timer with neither from nor to is refused", () => {
  assert.deepEqual(messages(checkView(view({ type: "timer", label: "Cooking" }), [])), [
    'content[0]: a timer counts up from a moment or down to one: { "type": "timer", "from": "=row.started" } or { "type": "timer", "to": "=row.ends" }.'
  ]);
});

test("a timer with both from and to is refused", () => {
  assert.deepEqual(messages(checkView(view({ type: "timer", from: "2026-12-24T18:00:00Z", to: "2026-12-25T18:00:00Z" }), [])), [
    "content[0]: a timer counts up from a moment or down to one, not both: give it from or to."
  ]);
});

test("a timer's moment that is neither a formula nor a date and time is refused", () => {
  assert.deepEqual(messages(checkView(view({ type: "timer", from: "soon", stop: 12 }), [])), [
    'content[0].from: is a moment: a formula giving one, such as "=row.started", or a date and time written as 2026-12-24T18:00:00Z.',
    'content[0].stop: is a moment: a formula giving one, such as "=row.stopped", or a date and time written as 2026-12-24T18:00:00Z.'
  ]);
});

test("a timer's moment from a number field is refused, naming the type", () => {
  assert.deepEqual(messages(checkApp(recordScreen({ type: "timer", from: "=data.session.minutes" }), [sessions])), [
    "screens.main.content[0].from: must be string, but this formula gives double."
  ]);
});

test("a setting a timer doesn't have is refused", () => {
  assert.deepEqual(messages(checkView(view({ type: "timer", from: "=now()", format: "minutes" }), [])), ['content[0].format: "format" isn\'t a setting of timer.']);
});

test("a screen saved before timers, with a progress bar, is still accepted", () => {
  assert.deepEqual(checkView(view({ type: "progress", value: 40, label: "Done" }, { type: "text", value: "Notes" }), []), []);
});

/** What a tryout (app_try) says of a screen of `content`, its session record `record`. */
async function outline(content, record = null) {
  const runtime = {
    query: async () => (record ? { record, records: [record], total: 1 } : { records: [], total: 0 }),
    action: async () => ({ effects: [] })
  };
  const trial = createTrial({ apps: {}, runtime, scripts: {} });
  const prepared = { version: { draft: true }, definition: recordScreen(...content), tables: [sessions], functions: undefined };
  return (await trial.tryScreen({ options: {} }, { slug: "kitchen", params: { id: "1" } }, { prepared })).shown.parts;
}

test("a tryout tells a running timer's time now, counting up", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-22T10:01:05Z") });
  const record = { id: 1, name: "Bread", started: "2026-12-22T10:00:00.000Z", stopped: null, minutes: null };
  assert.deepEqual(await outline([{ type: "timer", label: "Cooking", from: "=data.session.started", stop: "=data.session.stopped" }], record), [
    { timer: "Cooking", counts: "up", shows: "1:05", state: "running" }
  ]);
});

test("a tryout tells a stopped timer's time, in hours past an hour", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-22T15:00:00Z") });
  const record = { id: 1, name: "Bread", started: "2026-12-22T10:00:00.000Z", stopped: "2026-12-22T11:02:03.000Z", minutes: null };
  assert.deepEqual(await outline([{ type: "timer", label: "Cooking", from: "=data.session.started", stop: "=data.session.stopped" }], record), [
    { timer: "Cooking", counts: "up", shows: "1:02:03", state: "stopped" }
  ]);
});

test("a tryout tells a timer with no start yet as not started", async () => {
  const record = { id: 1, name: "Bread", started: null, stopped: null, minutes: null };
  assert.deepEqual(await outline([{ type: "timer", from: "=data.session.started" }], record), [{ timer: "", counts: "up", shows: "0:00", state: "not started" }]);
});

test("a tryout tells a countdown past its moment as done, at 0:00", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-25T10:00:00Z") });
  assert.deepEqual(await outline([{ type: "timer", label: "Until the party", to: "2026-12-24T18:00:00Z" }]), [
    { timer: "Until the party", counts: "down", shows: "0:00", state: "done" }
  ]);
});

test("the phone view tells a timer's time and whether it runs", () => {
  const parts = [
    { timer: "Cooking", counts: "up", shows: "1:05", state: "running" },
    { timer: "Until the party", counts: "down", shows: "4:59", state: "running" },
    { timer: "Cooking", counts: "up", shows: "1:02:03", state: "stopped" },
    { timer: "", counts: "up", shows: "0:00", state: "not started" }
  ];
  assert.deepEqual(phoneView(parts, "").parts, [
    'timer "Cooking": 1:05, counting up each second',
    'timer "Until the party": 4:59, counting down each second',
    'timer "Cooking": 1:02:03, stopped',
    "timer: 0:00, not started"
  ]);
});

test("the app's guide tells a timer's moments as written", () => {
  const content = [
    { type: "timer", label: "Cooking", from: "=row.started", stop: "=row.stopped" },
    { type: "timer", to: "=row.ends" }
  ];
  const guide = appGuide({ name: "Kitchen", definition: { home: "main", screens: { main: { content } } } });
  assert.equal(guide.slice(guide.indexOf("Shows:\n"), guide.indexOf("\n\n", guide.indexOf("Shows:"))), [
    "Shows:",
    "- timer Cooking: counts up from =row.started, stops at =row.stopped",
    "- timer : counts down to =row.ends"
  ].join("\n"));
});
