import { isWorkedOut } from "../shared/calculated.js";
import { isFileField } from "../shared/formulas.js";
import { isMultiple } from "../shared/multiple.js";
import { GateError } from "./validate.js";

/**
 * A cell's texts for its field: a field holding several (D-334) names its people or records comma-separated, as an
 * export writes them ("Kim, Lee"), each trimmed; any other field's cell is one text. None for an empty cell.
 */
export function cellTexts(field, cell) {
  const text = String(cell ?? "").trim();
  if (!text) return [];
  return isMultiple(field) ? text.split(",").map((each) => each.trim()).filter(Boolean) : [text];
}

/** A person cell's text as the member it names: their id as given, or the one member of that name. */
function personOf(field, text, members) {
  const ids = /^\d+$/u.test(text) ? [text] : members.get(text.toLowerCase()) || [];
  if (ids.length > 1) {
    throw new GateError(400, `${field.label}: ${ids.length} people in this home are called "${text}".`, {
      code: "apps_person_value_ambiguous",
      params: { field: field.label, count: ids.length, text }
    });
  }
  return ids[0] || text;
}

/** A link cell's text as the record it names: the one record of that title (titles, lowercased), else the text (an id). */
function linkOf(field, text, titles) {
  const ids = titles.get(field.id)?.get(text.toLowerCase()) || [];
  if (ids.length > 1) {
    throw new GateError(400, `${field.label}: ${ids.length} records are called "${text}".`, {
      code: "apps_link_value_ambiguous",
      params: { field: field.label, count: ids.length, text }
    });
  }
  return ids[0] || text;
}

/**
 * A spreadsheet cell as the gate expects it: money is written in units (12.50 → 1250 cents),
 * yes/no accepts yes, no, true, false, 1 and 0, a date may carry a time, a link is the linked
 * record's title (as exported) or its id, a person is a member's name (as exported) or id, several of them
 * comma-separated for a field holding several (D-334), and a date and time without a zone is read as UTC.
 */
export function fromSheet(table, row, titles, members = new Map()) {
  const input = {};
  for (const [fieldId, cell] of Object.entries(row || {})) {
    const field = table.fields.find((entry) => entry.id === fieldId);
    const text = String(cell ?? "").trim();
    // A calculated or roll-up column of an exported sheet is worked out again, never imported.
    // A file or picture goes onto a record by upload only (D-130): its column, a file's name, is skipped.
    if (!field || !text || isWorkedOut(field) || isFileField(field)) continue;
    if (field.type === "money") {
      // "$1,250.50" → "1250.50", "-$12.50" and "$-12.50" → "-12.50". A comma only groups thousands: a decimal comma
      // ("12,50") or one grouping nothing ("1,2,3") is refused, never read as an amount 100 times another.
      const signed = /^(-?)[^\d.-]{0,3}(-?)(.*)$/u.exec(text.replace(/\s/gu, ""));
      const digits = signed[3];
      const plain = `${signed[1] || signed[2] ? "-" : ""}${digits.replace(/,/gu, "")}`;
      if ((signed[1] && signed[2]) || !/^(?:\d{1,3}(?:,\d{3})+|\d*)(?:\.\d+)?$/u.test(digits) || !/\d/u.test(digits)) {
        throw new GateError(400, `${field.label}: must be an amount like 12.50.`, {
          code: "apps_value_amount_invalid",
          params: { field: field.label }
        });
      }
      input[fieldId] = Math.round(Number(plain) * 100);
    } else if (field.type === "yesno") {
      const word = text.toLowerCase();
      input[fieldId] = ["yes", "y", "true", "1"].includes(word) ? true : ["no", "n", "false", "0"].includes(word) ? false : text;
    } else if (field.type === "date") {
      input[fieldId] = /^\d{4}-\d{2}-\d{2}T/u.test(text) ? text.slice(0, 10) : text;
    } else if (field.type === "person") {
      const ids = cellTexts(field, text).map((each) => personOf(field, each, members));
      input[fieldId] = isMultiple(field) ? ids : ids[0];
    } else if (field.type === "datetime") {
      const plain = text.replace(" ", "T");
      input[fieldId] = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/u.test(plain) ? `${plain}Z` : plain;
    } else if (field.type === "link") {
      const ids = cellTexts(field, text).map((each) => linkOf(field, each, titles));
      input[fieldId] = isMultiple(field) ? ids : ids[0];
    } else {
      input[fieldId] = cell;
    }
  }
  return input;
}
