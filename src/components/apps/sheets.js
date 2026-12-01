import { PAGE_MAX, matchColumns, rowsFromSheet, toCell } from "@local/apps/shared";
import { appsApi } from "./appsApi.js";

// CSV and Excel files for the Data tab (D-35). Export writes a table's live records with field
// labels as headers; import reads the first sheet, matches its headers to fields by label or key,
// and sends the rows to the data gate, which checks every row before writing any (the cells and columns are
// sheetColumns.js's, which the bots' bulk actions share). The libraries load only when a file is read or written.
const IMPORT_PAGE = 500;

export { matchColumns, toCell };

export async function exportTable(key, format) {
  let table = null;
  const records = [];
  for (let page = 1; ; page += 1) {
    const result = await appsApi.records(key, { page, size: PAGE_MAX });
    table = result.table;
    records.push(...result.records);
    if (result.records.length < PAGE_MAX) break;
  }
  const fields = table.fields.filter((field) => !field.obsolete);
  const excel = format === "xlsx";
  const rows = [fields.map((field) => field.label), ...records.map((record) => fields.map((field) => toCell(field, record[field.id], excel)))];
  if (excel) {
    const { default: writeExcelFile } = await import("write-excel-file/browser");
    await writeExcelFile(rows, { sheet: table.label.slice(0, 31), dateFormat: "yyyy-mm-dd", stickyRowsCount: 1 }).toFile(`${table.key}.xlsx`);
  } else {
    const { stringify } = await import("csv-stringify/browser/esm/sync");
    download(new Blob([`\uFEFF${stringify(rows)}`], { type: "text/csv;charset=utf-8" }), `${table.key}.csv`);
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
  return parse(await file.text(), { bom: true, skip_empty_lines: true, relax_column_count: true });
}

// Sends the rows: first every page is checked, then (only if all pass) written. Returns
// { imported, errors }; errors name the file's row numbers.
export async function importRows(key, file, rows, columns) {
  const records = rowsFromSheet(rows, columns);
  const pages = [];
  for (let start = 0; start < records.length; start += IMPORT_PAGE) pages.push({ rows: records.slice(start, start + IMPORT_PAGE), firstRow: start + 2, file: file.name });
  const errors = [];
  for (const page of pages) errors.push(...(await appsApi.importRecords(key, { ...page, dryRun: true })).errors);
  if (errors.length) return { imported: 0, errors: errors.slice(0, 20) };
  let imported = 0;
  for (const page of pages) {
    const result = await appsApi.importRecords(key, page);
    if (result.errors.length) return { imported, errors: result.errors };
    imported += result.imported;
  }
  return { imported, errors: [] };
}
