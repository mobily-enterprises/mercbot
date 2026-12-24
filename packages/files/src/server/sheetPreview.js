import fs from "node:fs";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { crc32, inflateRawSync } from "node:zlib";
import { parse } from "csv-parse/sync";
import { FilesError } from "./fileStore.js";

// A spreadsheet as the viewer shows it: a table per sheet, with readable columns, instead of a printout whose narrow
// columns cut text and turn dates into ####. Only .xlsx and .csv are read here; other spreadsheets keep the pictures of
// their pages (officeApps.js pagesOf).

/**
 * What one preview carries at most; `more` says a sheet has more, which the download shows. `unpacked`: what an .xlsx's
 * parts may unpack to together, as they're read whole: about half a million filled cells, which take some 2 s and 400 MB
 * of memory to read (measured 2 Dec 2026: 50,000 rows of 10 cells, a 3 MB file, unpack to 28 MB). Past it the preview is
 * refused (`tooBig`): a zip bomb is a small file whose parts unpack to gigabytes.
 */
export const SHEET_LIMITS = Object.freeze({ sheets: 10, rows: 500, columns: 40, cell: 1000, unpacked: 30 * 1024 * 1024 });

const tooBig = () => new FilesError(413, `This spreadsheet is too big to preview: it unpacks to more than ${SHEET_LIMITS.unpacked / 1024 / 1024} MB. Download it to open it.`, {
  code: "files_preview_too_big"
});
// How much of a CSV is read for its preview: its start, to its last whole line, however big the file is.
const CSV_BYTES = 8 * 1024 * 1024;
// A spreadsheet bigger than this is read in a worker thread of its own, beside the server's own work: reading an 8 MB
// .csv took the server's one thread half a second and a 3 MB .xlsx two (measured 3 Dec 2026), and every other request
// waited for it. A smaller one is read here, as starting a worker costs more than it does.
const BESIDE_BYTES = 256 * 1024;

/** A CSV's start as text, to its last whole line within CSV_BYTES, and whether the file has more. */
async function csvStart(real) {
  const handle = await fs.promises.open(real, "r");
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(CSV_BYTES + 1), 0, CSV_BYTES + 1, 0);
    if (bytesRead <= CSV_BYTES) return { text: buffer.subarray(0, bytesRead).toString("utf8"), more: false };
    const end = buffer.lastIndexOf(0x0a, CSV_BYTES - 1);
    return { text: buffer.subarray(0, end + 1).toString("utf8"), more: true };
  } finally {
    await handle.close();
  }
}
export const READS_AS_SHEET = new Set(["xlsx", "csv"]);

// The parts of an .xlsx that read-excel-file reads; it leaves out the others, such as pictures.
const READ_PART = /\.xml(?:\.rels)?$/u;
const DIRECTORY_END = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
const unreadable = (why) => new Error(`This spreadsheet${why}.`);

/** `length` bytes of the file `handle` from `at`, all of which must be there. */
async function bytesAt(handle, at, length) {
  const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, at);
  if (bytesRead !== length) throw unreadable(" is cut short");
  return buffer;
}

/**
 * The parts of an .xlsx (opened as `handle`) that read-excel-file reads, as its archive's directory lists them, and what
 * they say they unpack to together (`total`), read from the directory alone: nothing is unpacked.
 * @param {import("node:fs/promises").FileHandle} handle
 */
async function listedParts(handle) {
  const { size } = await handle.stat();
  // The directory's end record is the last 22 bytes, before a comment of up to 64 KB.
  const tail = await bytesAt(handle, Math.max(0, size - 22 - 0xffff), Math.min(size, 22 + 0xffff));
  const end = tail.lastIndexOf(DIRECTORY_END);
  if (end < 0 || end + 22 > tail.length) throw unreadable(" isn't a .zip archive");
  const count = tail.readUInt16LE(end + 10);
  const directorySize = tail.readUInt32LE(end + 12);
  const directoryAt = tail.readUInt32LE(end + 16);
  // A ZIP64 archive (its counts and offsets past these fields) holds more than 4 GB or 65,535 parts.
  if (count === 0xffff || directorySize === 0xffffffff || directoryAt === 0xffffffff) throw tooBig();
  if (directoryAt + directorySize > size) throw unreadable(" isn't a whole .zip archive");
  const directory = await bytesAt(handle, directoryAt, directorySize);
  const listed = [];
  let total = 0;
  for (let at = 0, index = 0; index < count; index += 1) {
    if (at + 46 > directory.length || directory.readUInt32LE(at) !== 0x02014b50) throw unreadable(" isn't a whole .zip archive");
    const nameLength = directory.readUInt16LE(at + 28);
    const part = {
      flags: directory.readUInt16LE(at + 8),
      method: directory.readUInt16LE(at + 10),
      packed: directory.readUInt32LE(at + 20),
      unpacked: directory.readUInt32LE(at + 24),
      local: directory.readUInt32LE(at + 42),
      name: directory.toString("utf8", at + 46, at + 46 + nameLength)
    };
    at += 46 + nameLength + directory.readUInt16LE(at + 30) + directory.readUInt16LE(at + 32);
    if (!READ_PART.test(part.name)) continue;
    total += part.unpacked;
    listed.push(part);
  }
  return { listed, total };
}

/**
 * An .xlsx's parts that read-excel-file reads, unpacked, by name: those its archive's directory lists, whose sizes
 * there are added up, and refused past SHEET_LIMITS.unpacked, before any is unpacked. Each is unpacked to at most the
 * size it says, and must be that size. A part only its own header names (the directory doesn't list it) is never read.
 * @param {string} real
 * @returns {Promise<Map<string, Buffer>>}
 */
async function xlsxParts(real) {
  const handle = await fs.promises.open(real, "r");
  try {
    const { listed, total } = await listedParts(handle);
    if (total > SHEET_LIMITS.unpacked) throw tooBig();
    const parts = new Map();
    for (const part of listed) {
      if (part.flags & 1) throw unreadable(" is protected with a password");
      const header = await bytesAt(handle, part.local, 30);
      if (header.readUInt32LE(0) !== 0x04034b50) throw unreadable(" isn't a whole .zip archive");
      const dataAt = part.local + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
      // A part's packed bytes are never many more than its unpacked ones (deflate's own blocks add a few bytes).
      if (part.packed > part.unpacked + part.unpacked / 100 + 1024) throw unreadable(`'s ${part.name} isn't the size its archive says`);
      const packed = await bytesAt(handle, dataAt, part.packed);
      let data;
      try {
        if (part.method === 0) data = packed;
        else if (part.method === 8) data = inflateRawSync(packed, { maxOutputLength: Math.max(1, part.unpacked) });
        else throw unreadable(` packs ${part.name} in a way Mercbot doesn't read`);
      } catch (error) {
        if (error?.code !== "ERR_BUFFER_TOO_LARGE") throw error;
        data = null;
      }
      if (data?.length !== part.unpacked) throw unreadable(`'s ${part.name} isn't the size its archive says`);
      parts.set(part.name, data);
    }
    return parts;
  } finally {
    await handle.close();
  }
}

/**
 * A .zip of `parts` stored as they are, unpacked: what read-excel-file is given, so it reads exactly the parts
 * xlsxParts checked, and unpacks nothing more.
 * @param {Map<string, Buffer>} parts
 */
function storedZip(parts) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data] of parts) {
    const nameBytes = Buffer.from(name);
    const fields = (header, at) => {
      header.writeUInt16LE(0x0800, at);
      header.writeUInt16LE(0x21, at + 6);
      header.writeUInt32LE(crc32(data), at + 8);
      header.writeUInt32LE(data.length, at + 12);
      header.writeUInt32LE(data.length, at + 16);
      header.writeUInt16LE(nameBytes.length, at + 20);
    };
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    fields(local, 6);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    fields(central, 8);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(parts.size, 8);
  end.writeUInt16LE(parts.size, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const pad = (number) => String(number).padStart(2, "0");

/** A number as an app shows one (formulas.js showValue), as a sheet's General format shows it. */
function plainNumber(value) {
  return String(Math.abs(value) >= 1e10 ? Math.round(value) : Number(value.toPrecision(10)));
}

/**
 * The serial number a spreadsheet keeps a date as, from the Date read-excel-file made of it: the days since its 1900
 * epoch, with the time as their fraction. read-excel-file subtracts 25,569 days (to 1 Jan 1970, counting Excel's 29 Feb
 * 1900) from every serial, and adds a 1904 workbook's 1,462 first, so adding them back gives the serial in the 1900
 * system, before or after that day, with no time zone (numfmt then counts 1900's leap day as Excel does).
 * @param {Date} date
 */
const dateSerial = (date) => date.getTime() / 86400000 + 25569;

/**
 * A cell as text: a date as its cell's date format says (20/11/2026 for d/m/yyyy), or as 2026-11-23 (with its time
 * when it has one) when its cell has no date format, true and false as TRUE and FALSE, and a number
 * as its cell's number format says (sheetFormats), or else as an app shows one (plainNumber): a fraction to 10
 * significant figures, as a spreadsheet shows it, since a saved sum keeps floating-point noise in its last digits (84.6
 * saved as 84.6000000000001), and one of 10 digits or more whole. A whole number shows whole, however long.
 * @param {unknown} value
 * @param {(((value: number) => string) & { date: boolean }) | undefined} format the cell's number format, when it has one
 */
function cellText(value, format) {
  if (value === null || value === undefined) return "";
  if (typeof value === "number" && format) return format(value);
  if (typeof value === "number" && !Number.isInteger(value)) return plainNumber(value);
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "";
    if (format?.date) return format(dateSerial(value));
    // Excel keeps a time as a fraction of a day, so 09:30 can come back a hair early: to the nearest minute.
    const at = new Date(Math.round(value.getTime() / 60000) * 60000);
    const time = at.getUTCHours() || at.getUTCMinutes() ? ` ${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}` : "";
    return at.toISOString().slice(0, 10) + time;
  }
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return String(value).slice(0, SHEET_LIMITS.cell);
}

const unescapeXml = (text) => text.replace(/&(quot|apos|lt|gt|amp|#x?[0-9a-f]+);/giu, (_all, name) => ({
  quot: "\"", apos: "'", lt: "<", gt: ">", amp: "&"
})[name] ?? String.fromCodePoint(Number(name.startsWith("#x") ? `0${name.slice(1)}` : name.slice(1))));
const attribute = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`, "u"))?.[1];

/**
 * Each sheet's number formats, in the workbook's order of sheets: a Map from "row:column" (from 0) to the function
 * that shows a number in that cell as its format says, for the cells within SHEET_LIMITS whose style names a format
 * other than General: a format code of the file's own (numFmts) or one of Excel's built-in ones by its id, shown by
 * `numfmt`, which formats a number as a spreadsheet's format code says (0.00 as 84.60, #,##0 as 1,234, $#,##0.00 as
 * $84.60, 0% as 13%, d/m/yyyy as 20/11/2026), each function's `date` saying whether its format is a date's. A format it
 * can't read leaves the number as plainNumber shows it. The styles are read once for
 * the file; the cells of the sheets shown only to the last row shown.
 * @param {Map<string, Buffer>} parts
 * @param {typeof import("numfmt")} numfmt
 * @returns {Map<string, ((value: number) => string) & { date: boolean }>[]}
 */
function sheetFormats(parts, numfmt) {
  const text = (name) => parts.get(name)?.toString("utf8") ?? "";
  const targets = new Map();
  let stylesPart = "xl/styles.xml";
  for (const [relation] of text("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\b[^>]*>/gu)) {
    const target = unescapeXml(attribute(relation, "Target") ?? "");
    const name = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
    if (/\/styles$/u.test(attribute(relation, "Type") ?? "")) stylesPart = name;
    else targets.set(attribute(relation, "Id"), name);
  }
  const styles = text(stylesPart);
  const codes = new Map();
  for (const [tag] of styles.matchAll(/<numFmt\b[^>]*>/gu)) {
    codes.set(Number(attribute(tag, "numFmtId")), unescapeXml(attribute(tag, "formatCode") ?? ""));
  }
  const shows = new Map();
  const formats = [...(styles.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/u)?.[1] ?? "").matchAll(/<xf\b[^>]*>/gu)].map(([tag]) => {
    const id = Number(attribute(tag, "numFmtId") ?? 0);
    // Ids below 164 are Excel's own formats, which a file names without their code.
    const format = codes.get(id) ?? (id < 164 ? numfmt.getFormatFromId(id) : "");
    if (!format || /^general$/iu.test(format)) return null;
    if (!shows.has(format)) {
      const show = (value) => {
        try {
          return numfmt.format(format, value).trim().slice(0, SHEET_LIMITS.cell);
        } catch {
          return plainNumber(value);
        }
      };
      // A date shows by its format only when that is a date format numfmt reads; otherwise as 2026-11-20 (cellText).
      shows.set(format, Object.assign(show, { date: numfmt.isDateFormat(format) }));
    }
    return shows.get(format);
  });
  return [...text("xl/workbook.xml").matchAll(/<sheet\b[^>]*>/gu)].slice(0, SHEET_LIMITS.sheets).map(([sheet]) => {
    const cells = new Map();
    const id = sheet.match(/\s[\w-]+:id="([^"]*)"/u)?.[1];
    for (const [tag] of text(targets.get(id)).matchAll(/<c\b[^>]*>/gu)) {
      const [, letters, row] = attribute(tag, "r")?.match(/^([A-Z]+)(\d+)$/u) ?? [];
      if (!letters) continue;
      if (Number(row) > SHEET_LIMITS.rows) break;
      const format = formats[Number(attribute(tag, "s") ?? -1)];
      const column = [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);
      if (format && column <= SHEET_LIMITS.columns) cells.set(`${Number(row) - 1}:${column - 1}`, format);
    }
    return cells;
  });
}

/** A sheet's rows within the limits, its empty rows at the end and empty columns on the right left out. */
function shown(name, data, formats = new Map()) {
  const rows = data.map((row, at) => row.map((value, column) => cellText(value, formats.get(`${at}:${column}`))));
  while (rows.length && rows.at(-1).every((cell) => cell === "")) rows.pop();
  // Widest of all its rows, counted one by one: a long sheet's rows passed as arguments at once are past what a call takes.
  const width = rows.reduce((widest, row) => Math.max(widest, row.findLastIndex((cell) => cell !== "") + 1), 0);
  const more = rows.length > SHEET_LIMITS.rows || width > SHEET_LIMITS.columns;
  const columns = Math.min(width, SHEET_LIMITS.columns);
  return {
    name,
    rows: rows.slice(0, SHEET_LIMITS.rows).map((row) => Array.from({ length: columns }, (_cell, index) => row[index] ?? "")),
    more
  };
}

/**
 * The sheets of an .xlsx or .csv file, each `{ name, rows, more }`, rows as text cells, header first. An .xlsx that
 * unpacks to more than SHEET_LIMITS.unpacked is refused (FilesError 413 `files_preview_too_big`); one that can't be read
 * throws a plain Error. One bigger than BESIDE_BYTES is read in a worker thread, so the server's own work goes on.
 * @param {string} real the file on disk
 * @param {string} ext its extension
 * @returns {Promise<{ sheets: Array<{ name: string, rows: string[][], more: boolean }>, more: boolean }>}
 */
export async function sheetPreview(real, ext) {
  return (await readingWeight(real, ext)) > BESIDE_BYTES ? readBeside(real, ext) : readSheets(real, ext);
}

/**
 * What reading a spreadsheet costs, in bytes: a .csv's size, and what an .xlsx's parts that are read unpack to (its
 * archive's directory says), however small the file itself is: an .xlsx of repeated cells packs a hundred times smaller.
 * An archive whose directory can't be read is read where it's asked, which refuses it.
 */
async function readingWeight(real, ext) {
  if (ext !== "xlsx") return (await fs.promises.stat(real)).size;
  const handle = await fs.promises.open(real, "r");
  try {
    return (await listedParts(handle)).total;
  } catch {
    return 0;
  } finally {
    await handle.close();
  }
}

/**
 * At most this many spreadsheets are read beside the server's own work at once, each in a worker thread of its own
 * that may take some 400 MB (SHEET_LIMITS), for at most READ_SECONDS, and at most WAITING more wait their turn: past
 * that a preview is refused for now, so previews asked for at once never take the server's memory.
 */
const BESIDE = Object.freeze({ atOnce: 2, waiting: 20, seconds: 60, memoryMb: 1024 });
const busy = () => new FilesError(503, "Spreadsheet previews are busy right now. Try again in a moment, or download it to open it.", {
  code: "files_preview_busy"
});
const tooSlow = () => new FilesError(503, `This spreadsheet took more than ${BESIDE.seconds} seconds to preview. Download it to open it.`, {
  code: "files_preview_slow"
});
let reading = 0;
// readable-check: allow no-process-state - per-process: the previews waiting for one of this server's own worker threads
const turns = [];

/** readSheets in a worker thread of this module's own, its refusal or failure as it would throw here, in its turn. */
async function readBeside(real, ext) {
  if (reading >= BESIDE.atOnce) {
    if (turns.length >= BESIDE.waiting) throw busy();
    await new Promise((resolve) => turns.push(resolve));
  }
  reading += 1;
  try {
    return await readInWorker(real, ext);
  } finally {
    reading -= 1;
    turns.shift()?.();
  }
}

/**
 * readSheets in a worker thread, answered once the thread has ended: its answer, its failure, or, past BESIDE.seconds,
 * tooSlow, the thread stopped.
 */
function readInWorker(real, ext) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { sheetPreview: { real, ext } },
      resourceLimits: { maxOldGenerationSizeMb: BESIDE.memoryMb }
    });
    let outcome = null;
    const settle = (answer) => {
      outcome ??= answer;
      clearTimeout(timer);
      worker.terminate();
    };
    const timer = setTimeout(() => settle({ error: tooSlow() }), BESIDE.seconds * 1000);
    worker.once("message", (answer) => settle(answer.ok
      ? { preview: answer.preview }
      : { error: answer.status ? new FilesError(answer.status, answer.message, { code: answer.code }) : new Error(answer.message) }));
    worker.once("error", (error) => settle({ error }));
    worker.once("exit", (code) => {
      clearTimeout(timer);
      const { preview, error } = outcome ?? { error: new Error(`Reading the spreadsheet stopped (${code}).`) };
      if (error) reject(error);
      else resolve(preview);
    });
  });
}

/** How many spreadsheets are being read beside the server's own work, and how many wait their turn. */
export const __testables = Object.freeze({ beside: () => ({ reading, waiting: turns.length }), BESIDE });

/** The sheets of an .xlsx or .csv file, read here (sheetPreview). */
async function readSheets(real, ext) {
  if (ext === "csv") {
    const { text, more } = await csvStart(real);
    const rows = parse(text, { bom: true, relax_column_count: true, relax_quotes: true, skip_empty_lines: true });
    const sheet = shown("Sheet", rows);
    return { sheets: [{ ...sheet, more: sheet.more || more }], more: false };
  }
  // Loaded at the first .xlsx read, not with every server's start.
  const [{ default: readXlsxFile }, numfmt] = await Promise.all([import("read-excel-file/node"), import("numfmt")]);
  const parts = await xlsxParts(real);
  const sheets = await readXlsxFile(storedZip(parts));
  const formats = sheetFormats(parts, numfmt);
  const first = sheets.slice(0, SHEET_LIMITS.sheets);
  return { sheets: first.map((sheet, at) => shown(sheet.sheet, sheet.data, formats[at])), more: sheets.length > SHEET_LIMITS.sheets };
}

// A worker thread readBeside started: it reads the one spreadsheet it was given and answers.
if (!isMainThread && workerData?.sheetPreview) {
  const { real, ext } = workerData.sheetPreview;
  readSheets(real, ext).then(
    (preview) => parentPort.postMessage({ ok: true, preview }),
    (error) => parentPort.postMessage({
      ok: false,
      message: String(error?.message ?? error),
      ...(error instanceof FilesError ? { status: error.statusCode, code: error.code } : {})
    })
  );
}
