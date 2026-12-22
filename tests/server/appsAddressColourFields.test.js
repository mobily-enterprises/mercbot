import assert from "node:assert/strict";
import test from "node:test";
import { valueHref, webAddress } from "../../packages/apps/src/shared/addresses.js";
import { DEFAULT_TYPES, LOOKUP_SHOWS } from "../../packages/apps/src/shared/index.js";
import { celSchema, formulaRecord, showValue, TEXT_MAX } from "../../packages/apps/src/shared/formulas.js";
import { toCell } from "../../packages/apps/src/shared/sheetColumns.js";
import { FIELD_TYPES } from "../../packages/apps/src/server/registry.js";
import { STORAGE_TYPES } from "../../packages/apps/src/server/anyapi.js";
import { cleanRecord } from "../../packages/apps/src/server/validate.js";
import { fromSheet } from "../../packages/apps/src/server/sheetInput.js";
import { createTrial } from "../../packages/apps/src/server/trial.js";
import { phoneView } from "../../packages/apps/src/server/phoneView.js";
import { field } from "../support/appFields.mjs";

// Address and colour fields (D-334): an address is text, shown as a link to it on a map, and a colour one of the
// palette's named colours (COLOUR_NAMES), kept in lower case as an avatar's or a chip's colour takes it. A record made
// before its table had either field reads as having none.
const PLACES = {
  id: "t_places",
  key: "places",
  label: "Places",
  obsolete: false,
  fields: [field("f_name", "name", "text"), field("f_where", "where", "address"), field("f_colour", "colour", "colour")]
};
const refused = (input, code) => assert.throws(() => cleanRecord(PLACES, input), (error) => error.code === code, JSON.stringify(input));

test("an address and a colour are field types, each kept in a text slot", () => {
  assert.deepEqual(
    [FIELD_TYPES.includes("address"), FIELD_TYPES.includes("colour"), STORAGE_TYPES.address, STORAGE_TYPES.colour],
    [true, true, "string", "string"]
  );
});

test("an address is kept as typed, its line breaks too", () => {
  assert.deepEqual(cleanRecord(PLACES, { where: "1 Hay Street\nPerth WA 6000" }), { f_where: "1 Hay Street\nPerth WA 6000" });
});

test("an address longer than a text field's most is refused", () => {
  refused({ where: "x".repeat(TEXT_MAX + 1) }, "apps_value_too_long");
});

test("a colour is kept as its palette name in lower case, whatever its case as given", () => {
  assert.deepEqual(cleanRecord(PLACES, { colour: " Orange " }), { f_colour: "orange" });
});

test("a colour that isn't one of the palette's is refused", () => {
  refused({ colour: "mauve" }, "apps_value_colour_unknown");
});

test("an address's value is a link to it on a map, its lines joined", () => {
  const href = valueHref("address", "1 Hay Street\nPerth WA 6000");
  assert.deepEqual([href, webAddress(href)], ["https://www.openstreetmap.org/search?query=1%20Hay%20Street%2C%20Perth%20WA%206000", true]);
});

test("an empty address taps to nothing", () => {
  assert.deepEqual([valueHref("address", "  "), valueHref("address", null)], [null, null]);
});

test("formulas read an address and a colour as text, and a record made before them as having none", () => {
  const schema = celSchema(PLACES);
  assert.deepEqual([schema.where, schema.colour], ["string", "string"]);
  assert.deepEqual(formulaRecord(PLACES, { id: "1", name: "Office" }), { id: "1", name: "Office", where: "", colour: "" });
});

test("a colour is shown as its name, and an address as typed", () => {
  assert.deepEqual([showValue(PLACES.fields[2], "orange"), showValue(PLACES.fields[1], "1 Hay Street")], ["Orange", "1 Hay Street"]);
});

test("both may have a default and be shown by a lookup", () => {
  assert.deepEqual([DEFAULT_TYPES.has("address"), DEFAULT_TYPES.has("colour"), LOOKUP_SHOWS.includes("address"), LOOKUP_SHOWS.includes("colour")], [true, true, true, true]);
});

test("a sheet's colour is written as its name and read back in any case", () => {
  const cell = toCell(PLACES.fields[2], "orange", false);
  assert.deepEqual([cell, cleanRecord(PLACES, fromSheet(PLACES, { f_colour: "ORANGE" }, new Map()))], ["Orange", { f_colour: "orange" }]);
});

/** What app_try shows of a place's page, its rows `rows`, with the place the runtime answers `record`. */
async function placePage(rows, record) {
  const runtime = { query: async () => ({ record }), action: async () => ({ effects: [] }) };
  const trial = createTrial({ apps: {}, runtime, scripts: {} });
  const screen = { params: { id: { type: "string" } }, data: { place: { record: "places", id: "=params.id" } }, content: rows };
  const prepared = { version: { draft: true }, definition: { home: "place", screens: { place: screen } }, tables: [PLACES], functions: undefined };
  return trial.tryScreen({ options: {} }, { slug: "places", screen: "place", params: { id: "1" } }, { prepared });
}

test("app_try's outline gives an address row the map link it opens, and a colour row its colour", async () => {
  const { shown } = await placePage([
    { type: "field", label: "Where", value: "=data.place.where" },
    { type: "field", label: "Colour", value: "=data.place.colour" }
  ], { id: "1", name: "Office", where: "1 Hay Street", colour: "teal" });
  assert.deepEqual(shown.parts, [
    { field: "Where", value: "1 Hay Street", opens: "https://www.openstreetmap.org/search?query=1%20Hay%20Street" },
    { field: "Colour", value: "Teal", colour: "teal" }
  ]);
});

test("app_try's outline shows a place made before its address and colour as having neither", async () => {
  const { shown } = await placePage([
    { type: "field", label: "Where", value: "=data.place.where" },
    { type: "field", label: "Colour", value: "=data.place.colour" }
  ], { id: "1", name: "Office" });
  assert.deepEqual(shown.parts, [{ field: "Where", value: "Not set" }, { field: "Colour", value: "Not set" }]);
});

test("the phone view tells an address row as a map link and a colour row by its swatch", () => {
  assert.deepEqual(phoneView([
    { field: "Where", value: "1 Hay Street", opens: "https://www.openstreetmap.org/search?query=1%20Hay%20Street" },
    { field: "Colour", value: "Teal", colour: "teal" }
  ], "").parts, ['field "Where": 1 Hay Street, a link opening it on a map', 'field "Colour": Teal, with its teal swatch']);
});
