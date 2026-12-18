import { describe, expect, it, vi } from "vitest";
import { renderedWithPresses } from "./ssrPresses.js";

// Invite (plan 4.6): Invite hands the shell each pick, in the order picked, as { kind, id }, and closes; with no one
// left to invite, the field says everyone (or every bot) is in the room already, and a name that matches no one says so. The dialog renders its content in place,
// as it does once it's open in a browser.
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
const { default: MercbotInviteDialog } = await import("../../src/components/mercbot/MercbotInviteDialog.vue");

const PEOPLE = [{ id: "1", name: "Anna Rossi" }, { id: "2", name: "Ben Rossi" }, { id: "3", name: "Cara Bianchi" }];
const bot = (id, name) => ({ id, name, color: "#E65100", shape: "cloud", archivedAt: null });
const BOTS = [bot("7", "Chef"), bot("8", "Shopper")];
const room = (extra) => ({
  id: "55", kind: "private", title: "Plans", people: [{ userId: "1", name: "Anna Rossi" }, { userId: "2", name: "Ben Rossi" }],
  bots: [{ chatBotId: "70", botId: "7", name: "Chef" }], directBotId: null, directPerson: null, ...extra
});
const EVERYONE_IN = {
  people: PEOPLE.map((person) => ({ userId: person.id, name: person.name })),
  bots: BOTS.map((each, at) => ({ chatBotId: String(70 + at), botId: each.id, name: each.name }))
};

/** The open dialog on `chat`, after `drive`: what it drew and what it told the shell. */
async function dialog(chat, drive = () => {}) {
  const told = [];
  const shown = await renderedWithPresses(MercbotInviteDialog, {
    modelValue: true, chat, people: PEOPLE, bots: BOTS, me: "1",
    onAdd: (picks) => told.push(["add", picks]), "onUpdate:modelValue": (open) => told.push(["open", open])
  }, { drive });
  // The field is JSKIT's SelectField, which hands its words for no choices to Vuetify's autocomplete.
  return { ...shown, told, field: shown.drawn.find((each) => each.name === "VAutocomplete")?.props };
}

describe("Invite", () => {
  it("hands the shell each pick in the order picked, and closes", async () => {
    const { told } = await dialog(room(), (setup) => {
      setup.picked = ["bot:8", "person:3"];
      setup.add();
    });
    expect(told).toEqual([["add", [{ kind: "bot", id: "8" }, { kind: "person", id: "3" }]], ["open", false]]);
  });

  it("says everyone is in the room already when no one is left to invite", async () => {
    const { field } = await dialog(room(EVERYONE_IN));
    expect([field.items, field.noDataText]).toEqual([[], "Everyone is in this room already."]);
  });

  it("says no one matches a typed name while people remain to invite", async () => {
    const { field } = await dialog(room(), (setup) => {
      setup.search = "  Zed ";
    });
    expect([field.search, field.items.length, field.noDataText]).toEqual(["  Zed ", 2, "No one matches “Zed”."]);
  });

  it("says every bot is in the room already for someone inviting bots only", async () => {
    const { field } = await dialog(room({ ...EVERYONE_IN, kind: "public", visiting: true }));
    expect([field.items, field.noDataText]).toEqual([[], "Every bot is in this room already."]);
  });
});
