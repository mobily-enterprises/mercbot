import { IMPORT_LIMITS, PAGE_MAX, matchColumns, rowsFromSheet, toCell } from "@local/apps/shared";
import { appsApi } from "./appsApi.js";

// CSV and Excel files for the Data tab (D-35). Export writes a table's live records with field
// labels as headers; import reads the first sheet, matches its headers to fields by label or key,
// and sends the rows to the data gate, which checks every row before writing any (the cells and columns are
// sheetColumns.js's, which the bots' bulk actions share). The libraries load only when a file is read or written.

export { matchColumns, toCell };

// A spreadsheet runs a CSV cell that starts with =, +, -, @, a tab or a carriage return as a formula (CSV injection): a
// record's text, which members, bots and a public form's visitors write, could then open a link carrying the sheet's
// other cells, or run a command, on the computer of whoever opens the export. A CSV writes such a text after a ', as
// spreadsheets mark text, and reads it back without; an Excel file keeps every text a text cell already.
const FORMULA_START = /^[=+\-@\t\r]/u;
const csvCell = (cell) => (typeof cell === "string" && FORMULA_START.test(cell) ? `'${cell}` : cell);
const fromCsvCell = (cell) => (typeof cell === "string" && cell.startsWith("'") && FORMULA_START.test(cell.slice(1)) ? cell.slice(1) : cell);

export async function exportTable(key, format) {
  let table = null;
  const records = [];
  // Pages by record id (`after` the last one read), each its own rows without a count, however long the table.
  for (let after = "0"; ;) {
    const result = await appsApi.records(key, { after, size: PAGE_MAX });
    table = result.table;
    records.push(...result.records);
    if (!result.next) break;
    after = result.next;
  }
  const fields = table.fields.filter((field) => !field.obsolete);
  const excel = format === "xlsx";
  const rows = [fields.map((field) => field.label), ...records.map((record) => fields.map((field) => toCell(field, record[field.id], excel)))];
  if (excel) {
    const { default: writeExcelFile } = await import("write-excel-file/browser");
    await writeExcelFile(rows, { sheet: table.label.slice(0, 31), dateFormat: "yyyy-mm-dd", stickyRowsCount: 1 }).toFile(`${table.key}.xlsx`);
  } else {
    const { stringify } = await import("csv-stringify/browser/esm/sync");
    download(new Blob([`\uFEFF${stringify(rows.map((row) => row.map(csvCell)))}`], { type: "text/csv;charset=utf-8" }), `${table.key}.csv`);
  }
  return records.length;
}

function download(blob, name) {
  const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// The file's rows as arrays of cells, header first. Excel dates arrive as UTC dates.
export async function readSheetFile(file) {
  if (/\.xlsx$/iu.test(file.name)) {
    const { readSheet } = await import("read-excel-file/browser");
    return readSheet(file);
  }
  if (!/\.csv$/iu.test(file.name)) throw new Error("Choose a .csv or .xlsx file.");
  const { parse } = await import("csv-parse/browser/esm/sync");
  return parse(await file.text(), { bom: true, skip_empty_lines: true, relax_column_count: true }).map((row) => row.map(fromCsvCell));
}

/**
 * The most rows with problems an import lists: the server names at most this many and stops looking there
 * (dataGate.js importRecords), so a list this long may not be all of them.
 */
const IMPORT_PROBLEMS_SHOWN = 20;

/**
 * The words over an import's rows with problems: that nothing was imported (a file goes in whole or not at all), and,
 * for a list cut at IMPORT_PROBLEMS_SHOWN, that these are the first and the file may have more, so fixing them isn't
 * taken for fixing the file.
 * @param {Array<{ row: number, message: string }>} errors
 */
export function importProblemsLead(errors) {
  if (errors.length < IMPORT_PROBLEMS_SHOWN) return "Nothing was imported. Fix these rows and try again:";
  return `Nothing was imported. These are the first ${IMPORT_PROBLEMS_SHOWN} rows with problems; the file may have more. Fix them and try again:`;
}

const thousands = (count) => count.toLocaleString("en");

/**
 * Sends the whole file in one request, which the server checks and writes in one transaction: every row or none, however
 * far into the file a row is refused (decision of 2026-12-12). A file the server wouldn't take, more than
 * IMPORT_LIMITS.rows rows or bytes to send, is refused here in words (`refused`), nothing sent. Returns
 * { imported, errors }, errors naming the file's row numbers.
 */
export async function importRows(key, file, rows, columns) {
  if (rows.length > IMPORT_LIMITS.rows) {
    const refused = `This file has ${thousands(rows.length)} rows, and an import takes at most ${thousands(IMPORT_LIMITS.rows)}: split it into smaller files.`;
    return { imported: 0, errors: [], refused };
  }
  const body = { rows: rowsFromSheet(rows, columns), firstRow: 2, file: file.name };
  if (new Blob([JSON.stringify(body)]).size > IMPORT_LIMITS.bytes) {
    return { imported: 0, errors: [], refused: `This file is more than ${IMPORT_LIMITS.bytes / 1024 / 1024} MB to send: split it into smaller files.` };
  }
  return appsApi.importRecords(key, body);
}
