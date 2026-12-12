import assert from "node:assert/strict";
import test from "node:test";
import { evaluateFormula, useDaySource } from "../../packages/apps/src/shared/formulas.js";
import { withNamedFormulas } from "../../packages/apps/src/shared/namedFormulas.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// The words, groups and tones the Publishing desk's screens show, each branch of their formulas worked out as the screens
// work them out, on Monday 8 June 2026: the queue's headings, a post's and a story's time, a kind's summary and colour on
// the kinds list, and a kind's page. Each part is found by where it sits on its screen (its table and what it shows).
const definition = __testables.TEMPLATES.find((template) => template.key === "content_calendar").definition;
const functions = withNamedFormulas(definition.formulas, null);
const partsIn = (nodes) => (nodes || []).flatMap((node) => [node, ...partsIn(node.content), ...(node.tabs || []).flatMap((tab) => partsIn(tab.content))]);
const partOf = (screen, found) => partsIn(definition.screens[screen].content).find(found);
const recordOf = (screen) => partOf(screen, (part) => part.type === "record");
/** What `formula` says of each row. */
const said = (formula, rows) => rows.map((row) => evaluateFormula({ row: "map" }, formula, { row }, functions));

function onTheDay(context) {
  useDaySource(() => "2026-06-08");
  context.after(() => useDaySource(() => null));
}

test("the queue groups a post as didn't go out, overdue, today, tomorrow, this week, later or any time", (context) => {
  onTheDay(context);
  const queue = partOf("queue", (part) => part.type === "records" && part.from === "publishing_posts" && part.groupBy);
  const rows = [
    { status: "Failed", ideal_at: "2026-06-09T09:00:00.000Z" },
    { status: "Queued", ideal_at: "2026-06-07T09:00:00.000Z" },
    { status: "Queued", ideal_at: "2026-06-08T18:00:00.000Z" },
    { status: "Queued", ideal_at: "2026-06-09T09:00:00.000Z" },
    { status: "Queued", ideal_at: "2026-06-11T09:00:00.000Z" },
    { status: "Queued", ideal_at: "2026-06-15T09:00:00.000Z" },
    { status: "Queued", ideal_at: "2026-06-16T09:00:00.000Z" },
    { status: "Queued", ideal_at: "" }
  ];
  assert.deepEqual(said(queue.groupBy, rows), ["Didn't go out", "Overdue", "Today", "Tomorrow", "This week", "This week", "Later", "Any time"]);
});

test("a post's page says when it went out, was due or goes out, in danger's tone when it's late", (context) => {
  onTheDay(context);
  const { focus } = recordOf("post");
  const rows = [
    { status: "Posted", ideal_at: "2026-06-07T09:00:00.000Z", posted_at: "2026-06-07T09:05:00.000Z" },
    { status: "Failed", ideal_at: "2026-06-09T09:00:00.000Z" },
    { status: "Queued", ideal_at: "2026-06-07T09:00:00.000Z" },
    { status: "Typed in", ideal_at: "2026-06-07T09:00:00.000Z" },
    { status: "Draft", ideal_at: "2026-06-07T09:00:00.000Z" },
    { status: "Queued", ideal_at: "2026-06-08T09:00:00.000Z" },
    { status: "Queued", ideal_at: "" }
  ];
  assert.deepEqual(said(focus.label, rows), ["Went out", "Was due", "Was due", "Was due", "Goes out", "Goes out", "Goes out"]);
  assert.deepEqual(said(focus.tone, rows), ["primary", "primary", "danger", "danger", "primary", "primary", "primary"]);
});

test("a story's page says how far its key date is, gone by too", (context) => {
  onTheDay(context);
  const { label } = recordOf("story").focus;
  const days = ["", "2026-06-08", "2026-06-09", "2026-06-11", "2026-06-07", "2026-06-05"];
  assert.deepEqual(said(label, days.map((key_date) => ({ key_date }))), [
    "Key date", "Key date, today", "Key date, in 1 day", "Key date, in 3 days", "Key date, 1 day ago", "Key date, 3 days ago"
  ]);
});

test("the kinds list says each kind's limit and pictures, coloured by its family", () => {
  const kinds = partOf("kinds", (part) => part.type === "records" && part.from === "publishing_kinds");
  const rows = [
    { max_characters: 280, pictures: "Optional", family: "Social" },
    { max_characters: 2200, pictures: "Required", family: "Blog" },
    { max_characters: 0, pictures: "None", family: "Newsletter" },
    { max_characters: 0, pictures: "", family: "Video" },
    { max_characters: 500, pictures: "Optional", family: "" }
  ];
  assert.deepEqual(said(kinds.supporting, rows), ["280 characters", "2200 characters · picture needed", "No limit · words only", "No limit", "500 characters"]);
  assert.deepEqual(said(kinds.colour, rows), ["blue", "green", "orange", "red", "grey"]);
});

test("a kind's page says its limit, whether it takes pictures, and links that aren't clickable", () => {
  const { focus, chips } = recordOf("kind");
  const rows = [
    { max_characters: 280, pictures: "Required", links: "Not clickable" },
    { max_characters: 0, pictures: "None", links: "Clickable" },
    { max_characters: 2200, pictures: "Optional", links: "" }
  ];
  assert.deepEqual(said(focus.value, rows), ["280", "No limit", "2200"]);
  assert.deepEqual(said(chips[0].value, rows), ["Picture needed", "Words only", "Pictures optional"]);
  assert.deepEqual(said(chips[1].value, rows), ["Links not clickable", "", ""]);
});
