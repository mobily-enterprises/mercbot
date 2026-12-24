import assert from "node:assert/strict";
import diagnostics from "node:diagnostics_channel";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import writeExcelFile from "write-excel-file/node";
import { SHEET_LIMITS, __testables, sheetPreview } from "../../packages/files/src/server/sheetPreview.js";
import { tempFolder } from "../support/tempFolder.mjs";
import { xlsxParts, zipOf } from "../support/zipArchive.mjs";

// A spreadsheet in the viewer is a table per sheet (sheetPreview.js), never a printout whose narrow columns cut text
// and turn dates into ####: every sheet by name, dates as dates, numbers as a spreadsheet shows them, and within its limits.
const folder = (context) => tempFolder(context, "mercbot-sheet-");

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
      { name: "Gaps", rows: [["Port", "Missing piece", "Date raised", "Logged", "Open"], ["Northport", long, "20/11/2026", "20/11/2026 09:30", "TRUE"]], more: false },
      { name: "Notes", rows: [["Count"], ["42"]], more: false }
    ],
    more: false
  });
});

// A sum a spreadsheet saves can keep floating-point noise in its last digits (a total of 84.6 saved as
// 84.6000000000001, 0.1 + 0.2 as 0.30000000000000004): the viewer shows it as a spreadsheet does, to 10 significant
// figures, and a whole number whole.
test("an .xlsx number shows without floating-point noise, and a long whole number in full", async (context) => {
  const file = path.join(await folder(context), "family.xlsx");
  await writeExcelFile([
    { sheet: "Summary", data: [[{ value: "Total" }, { value: "Id" }, { value: "Share" }], [{ value: 84.6000000000001 }, { value: 123456789012345 }, { value: 0.1 + 0.2 }]] }
  ]).toFile(file);
  assert.deepEqual(await sheetPreview(file, "xlsx"), {
    sheets: [{ name: "Summary", rows: [["Total", "Id", "Share"], ["84.6", "123456789012345", "0.3"]], more: false }],
    more: false
  });
});

// A sheet's own number format says how a number reads: a money cell formatted 0.00 shows 84.60, not 84.6, as the
// spreadsheet shows it. Fixed decimals, thousands, a currency, a percentage, a negative section in brackets and
// scientific are shown as the format says, General as above, and a date and its time as its format says, whatever
// the server's time zone (a spreadsheet's dates have none): here one where 23:59 is already the next day.
test("an .xlsx number shows as its cell's number format says: decimals, thousands, currency, percent and dates", async (context) => {
  const zone = process.env.TZ;
  process.env.TZ = "Pacific/Auckland";
  context.after(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  const file = path.join(await folder(context), "budget.xlsx");
  await writeExcelFile([
    {
      sheet: "Budget",
      data: [
        [{ value: 84.6, format: "0.00" }, { value: 1234.5, format: "#,##0.00" }, { value: 84.6, format: "\"$\"#,##0.00" },
          { value: 1234.5, format: "€#,##0.00" }, { value: -1234.5, format: "$#,##0.00_);($#,##0.00)" }, { value: 0.125, format: "0%" },
          { value: 0.1 + 0.2, format: "0.0%" }, { value: 1.005, format: "0.00" }, { value: 42, format: "0.00" }],
        [{ value: 84.6 }, { value: 84.6000000000001, format: "General" }, { value: 12345.678, format: "0.00E+00" },
          { value: -0.001, format: "0.00" }, { value: 5, format: "0.00 \"kg\"" }, { value: 0, format: "#,##0.00;-#,##0.00;\"-\"" },
          { type: Date, value: new Date("2026-11-20T00:00:00Z"), format: "d/m/yyyy" }, { value: 1234567, format: "#,##0" },
          { type: Date, value: new Date("2026-11-20T23:59:00Z"), format: "d/m/yyyy hh:mm" }]
      ]
    }
  ]).toFile(file);
  assert.deepEqual(await sheetPreview(file, "xlsx"), {
    sheets: [{
      name: "Budget",
      rows: [
        ["84.60", "1,234.50", "$84.60", "€1,234.50", "($1,234.50)", "13%", "30.0%", "1.01", "42.00"],
        ["84.6", "84.6", "1.23E+04", "0.00", "5.00 kg", "-", "20/11/2026", "1,234,567", "20/11/2026 23:59"]
      ],
      more: false
    }],
    more: false
  });
});

// Excel writes its own number formats (0.00, #,##0.00, 0%, its dates, ...) by id alone, with no format code in the
// file; a format code the formatter can't read leaves the number as a plain one shows, and a date with no date format
// of its own (a cell of type d) shows as 2026-11-20. 59 and 61 are 28 Feb and 1 Mar 1900, either side of the 29 Feb
// 1900 Excel counts.
test("an .xlsx number with one of Excel's built-in formats, named by its id alone, shows as that format says", async (context) => {
  const file = path.join(await folder(context), "builtin.xlsx");
  const [workbook, relations] = xlsxParts({ name: "Costs", cell: "" });
  const cells = [[2, 84.6], [4, 1234.5], [9, 0.125], [10, 0.125], [3, 1234567], [0, 84.6], [14, 46346], [164, 84.6000000000001], [14, 59], [14, 61]];
  const xfs = cells.map(([id]) => `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`).join("");
  await writeFile(file, zipOf([
    workbook,
    { ...relations, text: relations.text.replace("</Relationships>", `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`) },
    { name: "xl/styles.xml", text: `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="0.00&quot;"/></numFmts><cellStyleXfs count="1"><xf numFmtId="0"/></cellStyleXfs><cellXfs count="${cells.length}">${xfs}</cellXfs></styleSheet>` },
    {
      name: "xl/worksheets/sheet1.xml",
      text: `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1">${
        cells.map(([, value], index) => `<c r="${String.fromCharCode(65 + index)}1" s="${index}"><v>${value}</v></c>`).join("")
        }<c r="K1" t="d"><v>2026-11-20T00:00:00Z</v></c></row></sheetData></worksheet>`
    }
  ]));
  assert.deepEqual(await sheetPreview(file, "xlsx"), {
    sheets: [{ name: "Costs", rows: [["84.60", "1,234.50", "13%", "12.50%", "1,234,567", "84.6", "11/20/2026", "84.6", "2/28/1900", "3/1/1900", "2026-11-20"]], more: false }],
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
// beside the server's own work, in a worker thread of its own, instead of stopping every other request until it's done;
// a small one is read at once, where it's asked.
test("previewing a big spreadsheet reads it in a worker thread, beside the server's own work; a small one where it's asked", async (context) => {
  const dir = await folder(context);
  const file = path.join(dir, "big.csv");
  const line = (index) => `row ${index},a longer description of the thing ${index},beta beta beta,${index * 3},gamma delta,${index % 7},zeta eta iota kappa`;
  await writeFile(file, Array.from({ length: 60000 }, (_row, index) => line(index)).join("\n"));
  const small = path.join(dir, "small.csv");
  await writeFile(small, "Port\nNorthport\n");
  // Every worker thread this process starts, as Node tells of it.
  const started = [];
  const noted = ({ worker }) => started.push(worker.threadId);
  diagnostics.subscribe("worker_threads", noted);
  context.after(() => diagnostics.unsubscribe("worker_threads", noted));

  const { sheets } = await sheetPreview(file, "csv");
  assert.equal(sheets[0].rows.length, SHEET_LIMITS.rows);
  assert.equal(sheets[0].more, true);
  assert.equal(started.length, 1, "the big one was read in a worker thread");
  assert.deepEqual(await sheetPreview(small, "csv"), { sheets: [{ name: "Sheet", rows: [["Port"], ["Northport"]], more: false }], more: false });
  assert.equal(started.length, 1, "the small one was read where it was asked");
});

/** Every worker thread this process starts while the test runs, as Node tells of it, and the most alive at once. */
function workersSeen(context) {
  const seen = { started: 0, alive: 0, most: 0 };
  const noted = ({ worker }) => {
    seen.started += 1;
    seen.alive += 1;
    seen.most = Math.max(seen.most, seen.alive);
    worker.once("exit", () => (seen.alive -= 1));
  };
  diagnostics.subscribe("worker_threads", noted);
  context.after(() => diagnostics.unsubscribe("worker_threads", noted));
  return seen;
}

// What reading an .xlsx costs is what its parts unpack to, not the file's size: one of repeated cells packs a hundred
// times smaller than it unpacks, so it's read beside the server's own work by what its archive's directory says.
test("an .xlsx that is small on disk but unpacks big is read in a worker thread, beside the server's own work", async (context) => {
  const file = path.join(await folder(context), "packed.xlsx");
  const [workbook, relations, sheet] = xlsxParts({ name: "Gaps", cell: "Port" });
  const cell = (row, column) => `<c r="${column}${row}" t="inlineStr"><is><t>Port</t></is></c>`;
  const rows = Array.from({ length: 30000 }, (_row, index) => `<row r="${index + 1}">${cell(index + 1, "A")}${cell(index + 1, "B")}</row>`).join("");
  const archive = zipOf([workbook, relations, { ...sheet, text: `<worksheet xmlns="${sheet.text.match(/xmlns="([^"]*)"/u)[1]}"><sheetData>${rows}</sheetData></worksheet>` }]);
  assert.ok(archive.length < 256 * 1024 && rows.length > 2 * 1024 * 1024, `${archive.length} bytes on disk, ${rows.length} unpacked`);
  await writeFile(file, archive);
  const seen = workersSeen(context);

  const { sheets } = await sheetPreview(file, "xlsx");
  assert.deepEqual(sheets.map((one) => [one.name, one.rows.length, one.rows[0], one.more]), [["Gaps", 500, ["Port", "Port"], true]]);
  assert.equal(seen.started, 1, "it was read in a worker thread");
});

/** A .csv big enough (some 6 MB) to be read beside the server's own work, in `dir`. */
async function bigCsv(dir, name) {
  const file = path.join(dir, name);
  const line = (index) => `row ${index},a longer description of the thing ${index},beta beta beta,${index * 3},gamma delta,${index % 7},zeta eta iota kappa`;
  await writeFile(file, Array.from({ length: 60000 }, (_row, index) => line(index)).join("\n"));
  return file;
}

// Each spreadsheet read beside the server's own work takes a worker thread of its own, which may take some 400 MB:
// previews asked for at once wait their turn, two at a time, rather than each taking its own.
test("at most two spreadsheets are read beside the server's own work at once, and the others wait their turn", async (context) => {
  const dir = await folder(context);
  const files = await Promise.all(["a.csv", "b.csv", "c.csv", "d.csv"].map((name) => bigCsv(dir, name)));
  const seen = workersSeen(context);

  const previews = await Promise.all(files.map((file) => sheetPreview(file, "csv")));
  assert.deepEqual(previews.map(({ sheets }) => sheets[0].rows.length), [500, 500, 500, 500]);
  assert.deepEqual({ started: seen.started, most: seen.most }, { started: 4, most: 2 });
});

// A spreadsheet whose reading goes on past its time is stopped, its worker thread with it, and the person told: the
// time is the server's clock, moved here.
test("a spreadsheet read beside the server's own work for more than a minute is stopped, saying so", async (context) => {
  const file = await bigCsv(await folder(context), "slow.csv");
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const seen = workersSeen(context);
  const preview = sheetPreview(file, "csv");
  while (__testables.beside().reading === 0) await new Promise((resolve) => setImmediate(resolve));
  context.mock.timers.tick(60 * 1000);

  await assert.rejects(preview, {
    status: 503,
    code: "files_preview_slow",
    message: "This spreadsheet took more than 60 seconds to preview. Download it to open it."
  });
  while (seen.alive) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(__testables.beside(), { reading: 0, waiting: 0 });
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
