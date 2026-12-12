import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { startStandInModel } from "../../tools/standInModel.mjs";

// The stand-in model plays a bot asked, in an ordinary chat, to add an event to the calendar, as the apps tour suggests
// (D-278): "Add lunch with Sam to my calendar for tomorrow at 1pm" adds it to Calendar's events through data_create,
// at 1pm tomorrow in the person's time zone (the state note's), for an hour; then the bot says it's there. Through its
// HTTP API, as the app calls it, on a clock held at the state note's moment, Monday 7 December 2026 at 10:00 GMT, which
// the stand-in reads in this process: 9pm that day in Sydney, so tomorrow is the 8th in both.

let standIn;
before(async () => {
  standIn = await startStandInModel();
});
after(() => standIn?.stop());

const TOOLS = ["data_tables", "data_query", "data_create"].map((name) => ({ type: "function", function: { name, parameters: { type: "object" } } }));
const WORDS = "Add lunch with Sam to my calendar for tomorrow at 1pm";
const state = (zone) => ({ role: "user", content: `Current state, from the system. It is the truth; earlier messages may be out of date:\n- Their time zone: ${zone}. It's now Monday 7 December at 10:00 GMT there.` });

/** One step of the stand-in's reply, with what came after the person's words. */
async function step(zone, afterWords = [], words = WORDS) {
  const response = await fetch(`${standIn.url}/premium/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "stand-in", tools: TOOLS, messages: [{ role: "system", content: "You are Mercbot." }, { role: "user", content: words }, ...afterWords, state(zone)] })
  });
  assert.equal(response.status, 200);
  return (await response.json()).choices[0].message;
}
const called = (message) => message.tool_calls?.map((toolCall) => [toolCall.function.name, JSON.parse(toolCall.function.arguments)]) ?? [];

/** A moment as a wall clock in `zone`: "YYYY-MM-DD HH:MM". */
const wallClock = (moment, zone) => new Intl.DateTimeFormat("en-CA", {
  timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
}).format(new Date(moment)).replace(", ", " ");
const NOW = Date.parse("2026-12-07T10:00:00Z");
/** The stand-in's clock, and this test's, held at NOW for `context`'s test. */
const held = (context) => context.mock.timers.enable({ apis: ["Date"], now: NOW });

test("asked to add lunch with Sam for tomorrow at 1pm, a bot adds it to Calendar's events, 1pm to 2pm in the person's time zone", async (context) => {
  held(context);
  const [[tool, args]] = called(await step("Europe/London"));
  assert.deepEqual([tool, args.table, args.values.title], ["data_create", "events", "Lunch with Sam"]);
  assert.deepEqual([args.values.starts, args.values.ends], ["2026-12-08T13:00:00.000Z", "2026-12-08T14:00:00.000Z"]);
});

test("it reads the person's words as a chat hands them, after their name", async () => {
  const [[tool, args]] = called(await step("Europe/London", [], `Pat: ${WORDS}`));
  assert.deepEqual([tool, args.values.title], ["data_create", "Lunch with Sam"]);
});

test("in another time zone, it's 1pm there", async (context) => {
  held(context);
  const [[, args]] = called(await step("Australia/Sydney"));
  assert.deepEqual([args.values.starts, wallClock(args.values.starts, "Australia/Sydney")], ["2026-12-08T02:00:00.000Z", "2026-12-08 13:00"]);
});

test("once the event is added, the bot says it's in the calendar", async () => {
  const first = await step("Europe/London");
  const added = [{ role: "assistant", content: "", tool_calls: first.tool_calls }, { role: "tool", tool_call_id: first.tool_calls[0].id, content: "{\"status\":\"added\"}" }];
  const then = await step("Europe/London", added);
  assert.deepEqual([called(then), then.content], [[], "Done: Lunch with Sam is in your calendar for tomorrow at 1pm."]);
});
