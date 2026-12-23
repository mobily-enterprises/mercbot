import { describe, expect, it } from "vitest";
import { linksOf } from "../../src/components/apps/tableLinks.js";

// How a table is linked (D-130), from the tables the page already has: links to, linked from, and extended by.
describe("table links", () => {
  const link = (id, target, extra = {}) => ({ id, key: id, type: "link", options: { target, ...extra } });
  const contacts = { id: "t1", key: "contacts", fields: [link("organisation", "t2")] };
  const organisations = { id: "t2", key: "organisations", fields: [] };
  const keys = (links) => Object.fromEntries(Object.entries(links).map(([way, list]) => [way, list.map((table) => table.key)]));

  it("are what a table links to, what links to it, and what extends it one to one", () => {
    const todos = { id: "t3", key: "todos", fields: [link("contact", "t1")] };
    const crm = { id: "t4", key: "crm_contacts", fields: [link("contact", "t1", { unique: true })] };
    expect(keys(linksOf(contacts, [contacts, organisations, todos, crm])))
      .toEqual({ linksTo: ["organisations"], linkedFrom: ["todos"], extendedBy: ["crm_contacts"] });
  });

  it("list a table linked by two of its fields once", () => {
    const todos = { id: "t3", key: "todos", fields: [link("contact", "t1"), link("helper", "t1")] };
    expect([keys(linksOf(contacts, [contacts, todos])).linkedFrom, keys(linksOf(todos, [contacts, todos])).linksTo])
      .toEqual([["todos"], ["contacts"]]);
  });

  it("leave out a table's links to itself", () => {
    const todos = { id: "t3", key: "todos", fields: [link("parent", "t3")] };
    expect(keys(linksOf(todos, [todos]))).toEqual({ linksTo: [], linkedFrom: [], extendedBy: [] });
  });

  it("leave out an obsolete table", () => {
    const old = { id: "t5", key: "old", obsolete: true, fields: [link("contact", "t1")] };
    expect(keys(linksOf(contacts, [contacts, organisations, old])).linkedFrom).toEqual([]);
  });

  it("leave out an obsolete field", () => {
    const deals = { id: "t6", key: "deals", fields: [{ ...link("contact", "t1"), obsolete: true }] };
    expect(keys(linksOf(contacts, [contacts, organisations, deals])).linkedFrom).toEqual([]);
  });

  it("are none for no table", () => {
    expect(linksOf(undefined, [contacts, organisations])).toEqual({ linksTo: [], linkedFrom: [], extendedBy: [] });
  });
});
