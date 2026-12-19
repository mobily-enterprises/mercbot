import assert from "node:assert/strict";
import test from "node:test";
import { CHART_SERIES_LIGHT, chartCommands } from "../../packages/files/src/server/officeApps.js";
import { CHART_SERIES } from "../../src/theme/palettes.js";

// A bot's chart picture (make_chart) is drawn on white paper in Mercbot's chart colours (ui-style.md §1: charts'
// colours come only from src/theme/palettes.js), the same as an app's charts and Spending: the server's copy is the
// client's light series.
test("the server's chart colours are the client's light chart series", () => {
  assert.deepEqual([...CHART_SERIES_LIGHT], [...CHART_SERIES.light]);
});

test("a chart picture is drawn in Mercbot's chart colours, the first series in the first", () => {
  const commands = chartCommands({ title: "Sales", type: "line", categories: ["A", "B"], series: [{ name: "Sales", values: [3, 5] }, { name: "Costs", values: [2, 1] }] });
  assert.equal(commands[0], `design.colors=${JSON.stringify({ colors: { accent1: "#2a78d6", accent2: "#eb6834", accent3: "#1baf7a", accent4: "#eda100", accent5: "#e87ba4", accent6: "#008300" } })}`);
  assert.equal(commands[1], `slide.layout=${JSON.stringify({ layout: "blank" })}`);
  assert.match(commands[2], /^insert\.chart=\{"type":"line"/u);
  assert.equal(commands[3], `chart.options=${JSON.stringify({ title: "Sales", dataLabels: true, legend: "b" })}`);
});

test("a one-series column chart's highest column stands out in the second chart colour", () => {
  const commands = chartCommands({ title: "Week", type: "column", categories: ["Mon", "Tue"], series: [{ name: "Sales", values: [3, 7] }] });
  assert.match(commands[0], /"accent1":"#2a78d6","accent2":"#eb6834"/u);
  assert.equal(commands[2], `insert.chart=${JSON.stringify({ type: "stackedColumn", rect: [40, 30, 880, 480], categories: ["Mon", "Tue"], series: [
    { name: "Sales", values: [3, 0] }, { name: "Highest", values: [0, 7] }] })}`);
});

test("a bar chart shortens a long category name with an ellipsis", () => {
  const long = "Household cleaning and laundry supplies"; // 39 characters
  const commands = chartCommands({ title: "Spend", type: "bar", categories: [long, "Food"], series: [{ name: "Spend", values: [3, 7] }] });
  assert.deepEqual(JSON.parse(commands[2].slice("insert.chart=".length)).categories, ["Household cleanin…", "Food"]);
});

test("a column chart keeps a long category name whole", () => {
  const long = "Household cleaning and laundry supplies";
  const commands = chartCommands({ title: "Spend", type: "column", categories: [long, "Food"], series: [{ name: "Spend", values: [3, 7] }] });
  assert.deepEqual(JSON.parse(commands[2].slice("insert.chart=".length)).categories, [long, "Food"]);
});

test("a bar chart keeps two long category names that start alike apart", () => {
  const categories = ["Household cleaning supplies, north", "Household cleaning supplies, south", "Food"];
  const commands = chartCommands({ title: "Spend", type: "bar", categories, series: [{ name: "Spend", values: [3, 7, 2] }] });
  assert.deepEqual(JSON.parse(commands[2].slice("insert.chart=".length)).categories, ["Household cl…north", "Household cl…south", "Food"]);
});

test("a bar chart numbers two long category names that start and end alike", () => {
  const categories = ["Household cleaning (A) supplies", "Household cleaning (B) supplies"];
  const commands = chartCommands({ title: "Spend", type: "bar", categories, series: [{ name: "Spend", values: [3, 7] }] });
  assert.deepEqual(JSON.parse(commands[2].slice("insert.chart=".length)).categories, ["Household clean… 1", "Household clean… 2"]);
});
