import { effectScope } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTurn } from "./settle.js";

// A record form's link pickers (D-35): they offer the target table's first records, search the server
// once the person's typing pauses, so a record past the first page can be picked, and always offer the
// record a field links to now, under its label. Against a stand-in for the records route that pages and
// searches as the server does (text fields, any case); the clock is the test's.
const server = vi.hoisted(() => ({ tables: {}, calls: [], hold: null, down: false }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: {
    records: async (table, params = {}) => {
      server.calls.push({ table, ...params });
      if (server.hold) await server.hold;
      if (server.down) throw Object.assign(new Error("Request failed with status 503."), { status: 503 });
      const text = String(params.search || "").toLowerCase();
      const found = server.tables[table].filter((record) => !text || String(record.f_name).toLowerCase().includes(text));
      return { records: found.slice(0, Number(params.size) || 50) };
    }
  }
}));
const { LINK_CHOICES, useLinkPickers } = await import("../../src/components/apps/linkPickers.js");

const people = { id: "t_people", key: "people", titleFieldId: "f_name" };
const companies = { id: "t_companies", key: "companies", titleFieldId: "f_name" };
const fields = [
  { id: "f_owner", type: "link", options: { target: "t_people" } },
  { id: "f_company", type: "link", options: { target: "t_companies" } },
  { id: "f_note", type: "text" }
];
const range = (count, name) => Array.from({ length: count }, (_, index) => ({ id: String(index + 1), f_name: `${name} ${index + 1}` }));
const values = (items) => items.map((item) => item.value);
// A search as the person types it: the picker's pause passes on the test's clock.
async function typed(links, ...search) {
  const searching = links.search(...search);
  await vi.advanceTimersByTimeAsync(300);
  await searching;
}

afterEach(() => vi.useRealTimers());

function serverWith(peopleCount) {
  server.tables = { people: range(peopleCount, "Person"), companies: range(3, "Company") };
  server.calls = [];
  server.hold = null;
}

describe("a record form's link pickers", () => {
  it("offer the record a field links to now, past the first page, under its label", async () => {
    serverWith(LINK_CHOICES + 150);
    const links = useLinkPickers();
    await links.open(fields, [people, companies], { id: "9", f_owner: { id: "240", label: "Person 240" }, f_company: null });
    expect(links.choices.f_owner[0]).toEqual({ title: "Person 240", value: "240" });
    expect(links.choices.f_owner.length).toBe(LINK_CHOICES + 1);
    expect(values(links.choices.f_company)).toEqual(["1", "2", "3"]);
  });

  it("search the server as the person types, and keep the record chosen now", async () => {
    vi.useFakeTimers();
    serverWith(LINK_CHOICES + 150);
    const links = useLinkPickers();
    await links.open(fields, [people, companies], null);
    expect(values(links.choices.f_owner)).not.toContain("245");
    await typed(links, "f_owner", "person 24", "3");
    expect(server.calls.at(-1)).toEqual({ table: "people", size: LINK_CHOICES, search: "person 24" });
    expect(values(links.choices.f_owner)).toEqual(["3", "24", ...Array.from({ length: 10 }, (_, index) => String(240 + index))]);
    // The chosen record's title in the box is no search: the first page comes back.
    await typed(links, "f_owner", "Person 240", "240");
    expect(server.calls.at(-1).search).toBeUndefined();
    expect(values(links.choices.f_owner)).toEqual(["240", ...range(LINK_CHOICES, "Person").map((record) => record.id)]);
  });

  it("search only once typing pauses for 300 ms, for the last words typed", async () => {
    vi.useFakeTimers();
    serverWith(5);
    const links = useLinkPickers();
    await links.open(fields, [people, companies], null);
    server.calls = [];
    links.search("f_owner", "per");
    await vi.advanceTimersByTimeAsync(299);
    const last = links.search("f_owner", "person 4");
    await vi.advanceTimersByTimeAsync(299);
    expect(server.calls, "no search while the person types").toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await last;
    expect(server.calls).toEqual([{ table: "people", size: LINK_CHOICES, search: "person 4" }]);
    expect(values(links.choices.f_owner)).toEqual(["4"]);
  });

  it("read every link field's records at once, each loading until its page arrives", async () => {
    serverWith(5);
    let release = () => {};
    server.hold = new Promise((resolve) => (release = resolve));
    const links = useLinkPickers();
    const opening = links.open(fields, [people, companies], null);
    await nextTurn();
    expect(server.calls.map((call) => call.table).sort(), "both fields asked before either answered").toEqual(["companies", "people"]);
    expect({ ...links.loading }).toEqual({ f_owner: true, f_company: true });
    release();
    await opening;
    expect(values(links.choices.f_owner)).toEqual(["1", "2", "3", "4", "5"]);
    expect({ ...links.loading }).toEqual({ f_owner: false, f_company: false });
  });
});

describe("a record form's link picker whose records couldn't be read", () => {
  it("says so under the field, and stops saying so once a search answers", async () => {
    vi.useFakeTimers();
    serverWith(3);
    server.down = true;
    const links = useLinkPickers();
    await links.open(fields, [people, companies], null);
    expect([links.problem("f_owner"), links.problem("f_company")]).toEqual([
      "The records to pick from couldn't load. Type to search again.",
      "The records to pick from couldn't load. Type to search again."
    ]);
    server.down = false;
    await typed(links, "f_owner", "Person");
    expect([links.problem("f_owner"), values(links.choices.f_owner)]).toEqual(["", ["1", "2", "3"]]);
  });
});

describe("a record form's link pickers when the form goes", () => {
  it("read nothing for a search still waiting for the typing pause, and let it end", async () => {
    vi.useFakeTimers();
    serverWith(5);
    const scope = effectScope();
    const links = scope.run(() => useLinkPickers());
    await links.open(fields, [people, companies], null);
    server.calls = [];
    let ended = false;
    links.search("f_owner", "person 4").then(() => (ended = true));
    scope.stop();
    await vi.advanceTimersByTimeAsync(300);
    expect([server.calls, ended]).toEqual([[], true]);
  });
});
