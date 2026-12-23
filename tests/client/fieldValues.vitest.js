import { describe, expect, it } from "vitest";
import { SHARED_TYPES, TEXT_INPUT, inputOf, linkItemsOf, localDateTime, personChoices, refreshedDraft, storedOf } from "../../src/components/apps/fieldValues.js";

// The new field types as both forms hold them (D-130): a person as their id, tags as a list, a date and time in the
// reader's zone for a datetime-local input, and back as the server takes them.
const field = (type) => ({ type });

describe("the shared field types in forms", () => {
  it("are the new types, with the right input for the text-like ones", () => {
    expect([...SHARED_TYPES].sort()).toEqual(["datetime", "duration", "longtext", "person", "tags", "time", "url"]);
    expect([TEXT_INPUT.url, TEXT_INPUT.datetime, TEXT_INPUT.time]).toEqual(["url", "datetime-local", "time"]);
  });

  it("hold a duration as people say it and send it as minutes; empty is nothing", () => {
    expect([inputOf(field("duration"), 90), inputOf(field("duration"), null)]).toEqual(["1 h 30 m", ""]);
    expect([storedOf(field("duration"), "1h30"), storedOf(field("duration"), "")]).toEqual([90, null]);
  });

  it("send a time of day as HH:MM, and words that are no duration as typed", () => {
    expect([storedOf(field("time"), "9:05"), storedOf(field("duration"), "soon")]).toEqual(["09:05", "soon"]);
  });

  it("hold a person as their id and send it back so; empty is nothing", () => {
    expect(inputOf(field("person"), { id: "12", label: "Ana" })).toBe("12");
    expect(inputOf(field("person"), null)).toBe(null);
    expect([storedOf(field("person"), "12"), storedOf(field("person"), "")]).toEqual(["12", null]);
  });

  it("list the home's people to pick from, and a member who has left by what the record shows", () => {
    const people = [{ id: "12", name: "Ana" }];
    expect(personChoices(people, { id: "12", label: "Ana" })).toEqual(people);
    expect(personChoices(people, null)).toEqual(people);
    expect(personChoices(people, { id: "17", label: "Former member" })).toEqual([...people, { id: "17", name: "Former member" }]);
  });

  it("hold a person field holding several as their ids and send them back so; none is nothing (D-334)", () => {
    const several = { type: "person", options: { multiple: true } };
    expect(inputOf(several, [{ id: "12", label: "Ana" }, { id: "17", label: "Bo" }])).toEqual(["12", "17"]);
    expect(inputOf(several, null)).toEqual([]);
    expect([storedOf(several, ["12", "17"]), storedOf(several, [])]).toEqual([["12", "17"], null]);
  });

  it("list each member who has left among several by what the record shows", () => {
    const people = [{ id: "12", name: "Ana" }];
    expect(personChoices(people, [{ id: "12", label: "Ana" }, { id: "17", label: "Former member" }])).toEqual([...people, { id: "17", name: "Former member" }]);
  });

  it("offer a link's records as its picker's items: the one it holds, or each of several", () => {
    const one = { type: "link", options: { target: "t" } };
    const several = { type: "link", options: { target: "t", multiple: true } };
    expect(linkItemsOf(one, { id: "5", label: "Acme" })).toEqual([{ value: "5", title: "Acme" }]);
    expect(linkItemsOf(several, [{ id: "5", label: "Acme" }, { id: "6", label: null }])).toEqual([{ value: "5", title: "Acme" }, { value: "6", title: "#6" }]);
    expect(linkItemsOf(several, null)).toEqual([]);
  });

  it("hold tags as a list, and an empty list is nothing", () => {
    expect(inputOf(field("tags"), ["a", "b"])).toEqual(["a", "b"]);
    expect(inputOf(field("tags"), null)).toEqual([]);
    expect([storedOf(field("tags"), ["a"]), storedOf(field("tags"), [])]).toEqual([["a"], null]);
  });

  it("show a moment in this browser's zone and send the same instant back", () => {
    const stored = "2026-11-24T08:30:00.000Z";
    const local = localDateTime(stored);
    expect(local).toBe("2026-11-24T08:30");
    expect(storedOf(field("datetime"), local)).toBe(stored);
    expect([localDateTime(""), localDateTime("nonsense"), storedOf(field("datetime"), "")]).toEqual(["", "", null]);
  });

  it("send a moment back unchanged, its seconds too, when nobody touched it", () => {
    for (const stored of ["2026-11-24T08:30:45.000Z", "2026-11-24T08:30:45.120Z"]) {
      expect(storedOf(field("datetime"), localDateTime(stored))).toBe(stored);
    }
  });

  it("show a moment in the reader's own zone, not UTC", () => {
    const before = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      expect(localDateTime("2026-11-24T08:30:00.000Z")).toBe("2026-11-24T03:30");
      expect(storedOf(field("datetime"), "2026-11-24T03:30")).toBe("2026-11-24T08:30:00.000Z");
    } finally {
      // The zone the run had, so the tests after this one read moments as they would without it.
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });
});

// A live screen re-reads a record a job or someone else changed (D-144): an edit form open on it keeps what the person
// typed and hasn't saved, and shows the record's new values in the fields they didn't touch; another record, or a
// field whose typing now matches the record (it was saved), starts afresh.
describe("a form's values when its record is read again", () => {
  const fields = [{ key: "title", type: "text" }, { key: "goal", type: "text" }, { key: "status", type: "choice" }];
  const asInput = (_field, value) => value ?? "";
  it("keeps what was typed in the same record, and takes the new values elsewhere", () => {
    const kept = refreshedDraft(fields, { title: "My water lesson", goal: "Why seeds drink", status: "Writing" }, new Set(["title"]),
      { id: "7", title: "Water", goal: "Why seeds drink", status: "Writing" }, { id: "7", title: "Water", goal: "Why seeds drink", status: "New" }, asInput);
    expect(kept).toEqual({ draft: { title: "My water lesson", goal: "Why seeds drink", status: "New" }, touched: new Set(["title"]) });
  });
  it("starts afresh on another record, and forgets typing the record now has", () => {
    const other = refreshedDraft(fields, { title: "Mine", goal: "", status: "" }, new Set(["title"]), { id: "7" }, { id: "8", title: "Soil", goal: "Roots", status: "New" }, asInput);
    expect(other).toEqual({ draft: { title: "Soil", goal: "Roots", status: "New" }, touched: new Set() });
    const saved = refreshedDraft(fields, { title: "Mine", goal: "", status: "" }, new Set(["title"]), { id: "7" }, { id: "7", title: "Mine", goal: "", status: "" }, asInput);
    expect(saved.touched).toEqual(new Set());
  });
});
