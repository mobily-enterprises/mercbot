import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import writeExcelFile from "write-excel-file/node";
import { SHEET_LIMITS, sheetPreview } from "../../packages/files/src/server/sheetPreview.js";
import { xlsxParts, zipOf } from "../support/zipArchive.mjs";

// A spreadsheet in the viewer is a table per sheet (sheetPreview.js), never a printout whose narrow columns cut text
// and turn dates into ####: every sheet by name, dates as dates, numbers as written, and within its limits.
async function folder(context) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mercbot-sheet-"));
  context.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("an .xlsx shows every sheet by name, with dates as dates and nothing cut short", async (context) => {
  const file = path.join(await folder(context), "gaps.xlsx");
  const long = "Only figures from the 2024 schedule, which the harbour master says are out of date";
  await writeExcelFile([
    {
      sheet: "Gaps",
      data: [
        [{ value: "Port" }, { value: "Missing piece" }, { value: "Date raised" }, { value: "Logged" }, { value: "Open" }],
        [{ value: "Northport" }, { value: long }, { type: Date, value: new Date("2026-11-20T00:00:00Z"), format: "dd/mm/yyyy" },
          { type: Date, value: new Date("2026-11-20T09:30:00Z"), format: "dd/mm/yyyy hh:mm" }, { type: Boolean, value: true }],
        [],
        []
      ]
    },
    { sheet: "Notes", data: [[{ value: "Count" }], [{ value: 42 }]] }
  ]).toFile(file);
  assert.deepEqual(await sheetPreview(file, "xlsx"), {
    sheets: [
      { name: "Gaps", rows: [["Port", "Missing piece", "Date raised", "Logged", "Open"], ["Northport", long, "2026-11-20", "2026-11-20 09:30", "TRUE"]], more: false },
      { name: "Notes", rows: [["Count"], ["42"]], more: false }
    ],
    more: false
  });
});

test("a .csv is one sheet, its quoting and byte-order mark read as Excel reads them, its rows evened out", async (context) => {
  const file = path.join(await folder(context), "ports.csv");
  await writeFile(file, '﻿Port,Note\nSouthport,"Berth 3, then 4"\nEastport\n\n');
  assert.deepEqual(await sheetPreview(file, "csv"), { sheets: [{ name: "Sheet", rows: [["Port", "Note"], ["Southport", "Berth 3, then 4"], ["Eastport", ""]], more: false }], more: false });
});

test("a big sheet shows its first rows and columns, and says there's more", async (context) => {
  const dir = await folder(context);
  const tall = path.join(dir, "tall.csv");
  await writeFile(tall, Array.from({ length: SHEET_LIMITS.rows + 20 }, (_row, index) => `row ${index}`).join("\n"));
  const rows = await sheetPreview(tall, "csv");
  assert.equal(rows.sheets[0].rows.length, SHEET_LIMITS.rows);
  assert.equal(rows.sheets[0].more, true);
  const wide = path.join(dir, "wide.csv");
  await writeFile(wide, Array.from({ length: SHEET_LIMITS.columns + 5 }, (_cell, index) => `c${index}`).join(","));
  const columns = await sheetPreview(wide, "csv");
  assert.equal(columns.sheets[0].rows[0].length, SHEET_LIMITS.columns);
  assert.equal(columns.sheets[0].more, true);
});

test("a .csv of 300,000 short rows shows its first rows and says there's more", async (context) => {
  const file = path.join(await folder(context), "long.csv");
  await writeFile(file, Array.from({ length: 300000 }, (_row, index) => `${index},x`).join("\n"));
  const { sheets } = await sheetPreview(file, "csv");
  assert.equal(sheets[0].rows.length, SHEET_LIMITS.rows);
  assert.deepEqual(sheets[0].rows.at(-1), [String(SHEET_LIMITS.rows - 1), "x"]);
  assert.equal(sheets[0].more, true);
});

// A big spreadsheet's preview takes its server half a second (an 8 MB .csv) to two (a 3 MB .xlsx) of reading: it reads
// beside the server's own work, which carries on meanwhile, instead of stopping every other request until it's done.
test("previewing a big spreadsheet leaves the server's own work going: its timers keep ticking meanwhile", async (context) => {
  const file = path.join(await folder(context), "big.csv");
  const line = (index) => `row ${index},a longer description of the thing ${index},beta beta beta,${index * 3},gamma delta,${index % 7},zeta eta iota kappa`;
  await writeFile(file, Array.from({ length: 60000 }, (_row, index) => line(index)).join("\n"));
  let ticks = 0;
  const timer = setInterval(() => {
    ticks += 1;
  }, 10);
  const { sheets } = await sheetPreview(file, "csv").finally(() => clearInterval(timer));
  assert.equal(sheets[0].rows.length, SHEET_LIMITS.rows);
  assert.equal(sheets[0].more, true);
  assert.ok(ticks >= 10, `the server's timers ticked ${ticks} times while the preview was read`);
});

// An .xlsx is a .zip whose parts the preview reads whole, and a zip bomb is a small one whose parts unpack to gigabytes:
// the preview reads at most SHEET_LIMITS.unpacked (30 MB) of them, by the sizes the archive's directory gives, before
// unpacking any, and only the parts that directory lists, each no bigger than it says.
const TOO_BIG = {
  status: 413,
  code: "files_preview_too_big",
  message: "This spreadsheet is too big to preview: it unpacks to more than 30 MB. Download it to open it."
};

test("an .xlsx whose parts say they unpack to more than a preview reads is refused, saying so, before any is unpacked", async (context) => {
  const dir = await folder(context);
  const bomb = path.join(dir, "bomb.xlsx");
  await writeFile(bomb, zipOf(xlsxParts({ name: "Gaps", cell: "Port", declared: 3 * 1024 ** 3 })));
  const atTheLimit = path.join(dir, "big.xlsx");
  await writeFile(atTheLimit, zipOf([
    ...xlsxParts({ name: "Gaps", cell: "Port" }),
    { name: "xl/worksheets/sheet2.xml", text: "<worksheet/>", declared: SHEET_LIMITS.unpacked }
  ]));
  for (const file of [bomb, atTheLimit]) {
    await assert.rejects(sheetPreview(file, "xlsx"), (error) => {
      assert.deepEqual({ status: error.status, code: error.code, message: error.message }, TOO_BIG, file);
      return true;
    });
  }
  assert.equal(SHEET_LIMITS.unpacked, 30 * 1024 ** 2);
});

test("an .xlsx part its archive's directory doesn't list is never read, however big it says it is", async (context) => {
  const file = path.join(await folder(context), "hidden.xlsx");
  await writeFile(file, zipOf([
    ...xlsxParts({ name: "Gaps", cell: "Port" }),
    { name: "xl/worksheets/sheet9.xml", text: "<worksheet/>", declared: 3 * 1024 ** 3, unlisted: true }
  ]));
  assert.deepEqual(await sheetPreview(file, "xlsx"), { sheets: [{ name: "Gaps", rows: [["Port"]], more: false }], more: false });
});

test("an .xlsx part that unpacks to more than it says is refused, not unpacked past it", async (context) => {
  const file = path.join(await folder(context), "lying.xlsx");
  await writeFile(file, zipOf(xlsxParts({ name: "Gaps", cell: "Port".repeat(1000), declared: 100 })));
  await assert.rejects(sheetPreview(file, "xlsx"), { message: "This spreadsheet's xl/worksheets/sheet1.xml isn't the size its archive says." });
});
