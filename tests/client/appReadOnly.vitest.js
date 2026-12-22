import { describe, expect, it } from "vitest";
import { forWhatTheyMayChange } from "../../src/components/apps/appReadOnly.js";
import { expandApp } from "../../packages/apps/src/shared/library.js";

// A table the person may only read (D-138) offers them no change: Add, Edit, Remove, the tick, row buttons and menus,
// swipes and moving cards are hidden, a record's form shows its values read-only, and the parts keep their places, since
// the server finds a part's steps by its place. A table they may change keeps every control.
const field = (key, type, options = {}) => ({ id: key, key, label: key, type, options, obsolete: false });
const tables = [
  { id: "family", key: "family", label: "Family", obsolete: false, fields: [field("name", "text", { required: true }), field("born", "date"), field("here", "yesno"), field("role", "choice", { choices: ["Parent", "Child"] })] },
  { id: "notes", key: "notes", label: "Notes", obsolete: false, fields: [field("text", "text", { required: true })] }
];
const definition = expandApp({
  home: "people",
  navigation: { items: [{ screen: "people", label: "People", icon: "person" }] },
  screens: {
    people: {
      content: [
        { type: "records", kind: "list", from: "family", name: "person", title: "=row.name", tick: "here", open: "person", empty: "Nobody yet." },
        { type: "records", kind: "board", from: "family", column: "role", name: "person", title: "=row.name", open: "person" },
        { type: "records", kind: "list", from: "notes", name: "note", title: "=row.text", add: "quick", empty: "No notes." }
      ]
    },
    person: {
      params: { id: { type: "string" } },
      parent: "people",
      title: "=data.person.name",
      data: { person: { record: "family", id: "=params.id" } },
      content: [{ type: "record", from: "family", name: "person", title: "=row.name", remove: true, fields: ["born", "role"] }]
    }
  }
}, tables);
const walk = (nodes) => (nodes || []).flatMap((node) => [node, ...walk(node?.content), ...(node?.tabs || []).flatMap((tab) => walk(tab.content))]);
const shown = (screen) => walk(screen.content).filter((node) => node.showIf !== "=false");
const labels = (screen, type) => shown(screen).filter((node) => node.type === type).map((node) => node.label);

describe("a table the person may only read", () => {
  it("keeps every control when they may change every table", () => {
    expect(forWhatTheyMayChange(definition, tables.map((table) => ({ key: table.key, canChange: true })))).toBe(definition);
  });

  it("hides adding, ticking, moving, editing and removing its records, and keeps another table's", () => {
    // What the screens offer someone who may change it.
    expect(walk(definition.screens.people.content).find((node) => node.type === "list" && node.rows?.includes("family")).leading?.checkbox).toBeTruthy();
    expect(labels(definition.screens.people, "fab")).toEqual(["Add a person", "Add a person"]);
    expect(labels(definition.screens.person, "button").filter((label) => /Edit|Remove/u.test(label))).toEqual(["Edit", "Remove"]);
    const seen = forWhatTheyMayChange(definition, [{ key: "family", canChange: false }, { key: "notes", canChange: true }]);
    const people = seen.screens.people;
    const list = walk(people.content).find((node) => node.type === "list" && node.rows?.includes("family"));
    expect(list.leading?.checkbox).toBeUndefined();
    expect(walk(people.content).find((node) => node.type === "board").move).toBe(false);
    expect(labels(people, "fab")).toEqual([]);
    expect(shown(people).filter((node) => node.type === "input").map((node) => node.label)).toEqual(["Add a note"]);
    const person = seen.screens.person;
    expect([...labels(person, "button")].filter((label) => /Edit|Remove|Save/u.test(label))).toEqual([]);
    expect(walk(person.content).length).toBe(walk(definition.screens.person.content).length);
  });
});

describe("a saving box and a row's switch on a table the person may only read", () => {
  const screens = {
    person: {
      params: { id: { type: "string" } },
      data: { person: { record: "family", id: "=params.id" }, all: { from: "family" } },
      content: [
        { type: "input", label: "Name", value: "=data.person.name", onSave: [{ update: { record: "=data.person", set: { name: "=input.value" } } }] },
        { type: "list", rows: "=data.all", title: "=row.name", trailing: { switch: { checked: "=row.here", do: [{ update: { record: "=row", set: { here: "=!row.here" } } }] } } }
      ]
    }
  };
  const seen = () => forWhatTheyMayChange({ home: "person", screens }, [{ key: "family", canChange: false }]).screens.person;

  it("hides the box that would save the record", () => {
    expect(seen().content[0].showIf).toBe("=false");
  });

  it("takes the switch off the list's rows", () => {
    expect(seen().content[1].trailing).toBeUndefined();
  });
});
