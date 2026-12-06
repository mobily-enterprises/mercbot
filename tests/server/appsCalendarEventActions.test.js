import assert from "node:assert/strict";
import test from "node:test";
import { evaluateFormula } from "../../packages/apps/src/shared/formulas.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// The quality pass (6 Dec): an event of a calendar feed (D-260) is read-only, and its page says so, but still offered
// Change and Remove, which the calendar layer only refuses. Its page offers neither; an event of a calendar the layer
// changes there (CalDAV, Google, Outlook), and one of no calendar, offers both. The page's `data.calendar` is
// event_calendar's answer: none for an event of no calendar.
const calendar = __testables.TEMPLATES.find((template) => template.key === "calendar");
const page = calendar.definition.screens.event.content.find((node) => node.type === "record");

/** Whether the event's page offers the action labelled `label`, its calendar being `calendars` (event_calendar's). */
function offered(label, calendars) {
  const { showIf } = page.actions.find((action) => action.label === label);
  return showIf === undefined || evaluateFormula({ data: "map" }, showIf, { data: { calendar: calendars } }) === true;
}

test("a calendar feed's event offers no Change or Remove; a CalDAV calendar's, and one of no calendar, both", () => {
  const feed = [{ id: "1", name: "School terms", provider: "Calendar feed", linked: true, words: "School terms · Calendar feed" }];
  const caldav = [{ id: "2", name: "Work", provider: "CalDAV", linked: true, words: "Work · CalDAV calendar" }];
  assert.deepEqual(
    [feed, caldav, []].map((calendars) => ["Change", "Remove"].map((label) => offered(label, calendars))),
    [[false, false], [true, true], [true, true]]
  );
});
