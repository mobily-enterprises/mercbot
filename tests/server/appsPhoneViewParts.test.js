import assert from "node:assert/strict";
import test from "node:test";
import { phoneView } from "../../packages/apps/src/server/phoneView.js";

// app_try's phone view (D-283) of the parts appsPhoneView.test.js doesn't show: a layout's supporting pane, where the
// frame draws it, and any other part by its kind and words; and a picture behind the words the save check can't measure.
const WHERE = "beside the screen on a wide window, under it on a phone";

test("a supporting pane is told as what comes after the screen and where the frame draws it", () => {
  assert.deepEqual(phoneView([{ supporting: "Today's lesson", where: WHERE, parts: [] }], "").parts, [
    `then Today's lesson, ${WHERE}`
  ]);
});

test("a supporting pane with no label is told as its supporting pane", () => {
  assert.deepEqual(phoneView([{ supporting: "", where: WHERE, parts: [] }], "").parts, [`then its supporting pane, ${WHERE}`]);
});

test("any other part is told as its kind and its words", () => {
  assert.deepEqual(phoneView([{ fab: "Add", press: "content/0/do" }, { divider: true }], "").parts, ['fab "Add"', "divider"]);
});

test("a picture behind the words whose strength can't be measured is told as one the save check refuses", () => {
  const png = ':root { background-image: url("data:image/png;base64,iVBORw0KGgo=") }';
  assert.equal(phoneView([], png).behind, "a picture whose strength can't be measured: the save check refuses it");
});
