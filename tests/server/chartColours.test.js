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
