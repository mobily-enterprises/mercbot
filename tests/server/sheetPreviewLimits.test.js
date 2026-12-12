import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import diagnostics from "node:diagnostics_channel";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import writeExcelFile from "write-excel-file/node";
import { FilesError } from "../../packages/files/src/server/fileStore.js";
import { SHEET_LIMITS, sheetPreview } from "../../packages/files/src/server/sheetPreview.js";
import { tempFolder } from "../support/tempFolder.mjs";
import { xlsxParts, zipOf } from "../support/zipArchive.mjs";

// A spreadsheet preview's limits and refusals (sheetPreview.js), past what sheetPreview.test.js shows: the first ten
// sheets of a bigger workbook, a cell cut at 1,000 characters, a .csv read to its last whole line in its first 8 MB, and
// the .xlsx archives it won't read (ZIP64, a password, a packing it doesn't know), refused in its own words, in a worker
// thread as where it's asked.
const folder = (context) => tempFolder(context, "mercbot-sheet-limits-");

/** The central directory record of the part named `name` in the .zip `archive`, by its offset. */
function centralRecordOf(archive, name) {
  const end = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  for (let at = archive.readUInt32LE(end + 16); at < end;) {
    const nameLength = archive.readUInt16LE(at + 28);
    if (archive.toString("utf8", at + 46, at + 46 + nameLength) === name) return at;
    at += 46 + nameLength + archive.readUInt16LE(at + 30) + archive.readUInt16LE(at + 32);
  }
  throw new Error(`${name} isn't in the archive's directory`);
}

/** An .xlsx of one sheet, Gaps, as zipOf makes it, changed by `change(archive)` before it's written to `name`. */
async function changedXlsx(context, name, change) {
  const archive = zipOf(xlsxParts({ name: "Gaps", cell: "Port" }));
  change(archive);
  const file = path.join(await folder(context), name);
  await writeFile(file, archive);
  return file;
}

test("a workbook of more than ten sheets shows its first ten, and says there's more", async (context) => {
  const file = path.join(await folder(context), "many.xlsx");
  const names = Array.from({ length: SHEET_LIMITS.sheets + 1 }, (_sheet, index) => `Week ${index + 1}`);
  await writeExcelFile(names.map((name) => ({ sheet: name, data: [[{ value: name }]] }))).toFile(file);
  const preview = await sheetPreview(file, "xlsx");
  assert.deepEqual(preview.sheets.map((sheet) => [sheet.name, sheet.rows]), names.slice(0, 10).map((name) => [name, [[name]]]));
  assert.equal(preview.more, true);
});

test("a cell longer than 1,000 characters shows its first 1,000", async (context) => {
  const file = path.join(await folder(context), "long-cell.csv");
  await writeFile(file, `Note\n${"a".repeat(600)}${"b".repeat(600)}\n`);
  assert.deepEqual(await sheetPreview(file, "csv"), {
    sheets: [{ name: "Sheet", rows: [["Note"], [`${"a".repeat(600)}${"b".repeat(400)}`]], more: false }],
    more: false
  });
});

// A .csv's preview reads its first 8 MB to the last whole line there: rows of 31 cells (about 30 kB each), so the line
// that crosses 8 MB comes long before the 500-row limit.
test("a .csv over 8 MB shows the whole lines in its first 8 MB, and says there's more", async (context) => {
  const file = path.join(await folder(context), "wide-rows.csv");
  const cells = (index) => [String(index), ...Array.from({ length: 29 }, () => "y".repeat(999)), `end ${index}`];
  const lines = Array.from({ length: 320 }, (_row, index) => `${cells(index).join(",")}\n`);
  await writeFile(file, lines.join(""));
  // The rows whose whole line, newline included, is in the first 8 MB.
  let bytes = 0;
  const whole = lines.findIndex((line) => (bytes += Buffer.byteLength(line)) > 8 * 1024 * 1024);
  assert.equal(whole, 289);
  const { sheets, more } = await sheetPreview(file, "csv");
  assert.equal(sheets[0].rows.length, 289);
  assert.deepEqual(sheets[0].rows.at(-1), cells(288));
  assert.deepEqual([sheets[0].more, more], [true, false]);
});

test("a ZIP64 .xlsx is refused as too big to preview", async (context) => {
  // The directory's end record says 0xffff parts: the count is in the ZIP64 record, as an archive of more parts has it.
  const file = await changedXlsx(context, "zip64.xlsx", (archive) => {
    const end = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    archive.writeUInt16LE(0xffff, end + 8);
    archive.writeUInt16LE(0xffff, end + 10);
  });
  await assert.rejects(sheetPreview(file, "xlsx"), (error) => {
    assert.deepEqual({ status: error.status, code: error.code, message: error.message }, {
      status: 413,
      code: "files_preview_too_big",
      message: "This spreadsheet is too big to preview: it unpacks to more than 30 MB. Download it to open it."
    });
    return true;
  });
});

test("an .xlsx protected with a password is refused, saying so", async (context) => {
  const file = await changedXlsx(context, "locked.xlsx", (archive) => {
    const at = centralRecordOf(archive, "xl/worksheets/sheet1.xml");
    archive.writeUInt16LE(archive.readUInt16LE(at + 8) | 1, at + 8);
  });
  await assert.rejects(sheetPreview(file, "xlsx"), { message: "This spreadsheet is protected with a password." });
});

test("an .xlsx part packed in a way Mercbot doesn't read is refused, naming the part", async (context) => {
  // Method 12 is bzip2, which .zip allows and Node doesn't unpack.
  const file = await changedXlsx(context, "bzip2.xlsx", (archive) => {
    archive.writeUInt16LE(12, centralRecordOf(archive, "xl/worksheets/sheet1.xml") + 10);
  });
  await assert.rejects(sheetPreview(file, "xlsx"), { message: "This spreadsheet packs xl/worksheets/sheet1.xml in a way Mercbot doesn't read." });
});

// A spreadsheet past 256 kB is read in a worker thread: one it refuses there is refused as it would be where it's asked,
// with its status and code, which the route answers the person with.
test("a big .xlsx refused in its worker thread is refused with the same status, code and words", async (context) => {
  const file = path.join(await folder(context), "big-bomb.xlsx");
  await writeFile(file, zipOf([
    ...xlsxParts({ name: "Gaps", cell: "Port", declared: 3 * 1024 ** 3 }),
    // A picture the preview never reads, which makes the file big enough to be read beside the server's own work.
    { name: "xl/media/image1.png", text: randomBytes(400 * 1024).toString("base64") }
  ]));
  const started = [];
  const noted = ({ worker }) => started.push(worker.threadId);
  diagnostics.subscribe("worker_threads", noted);
  context.after(() => diagnostics.unsubscribe("worker_threads", noted));
  await assert.rejects(sheetPreview(file, "xlsx"), (error) => {
    assert.ok(error instanceof FilesError, `a FilesError, not ${error?.name}`);
    assert.deepEqual({ status: error.status, code: error.code, message: error.message }, {
      status: 413,
      code: "files_preview_too_big",
      message: "This spreadsheet is too big to preview: it unpacks to more than 30 MB. Download it to open it."
    });
    return true;
  });
  assert.equal(started.length, 1, "it was read in a worker thread");
});
