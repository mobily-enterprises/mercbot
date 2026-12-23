import { beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { rendered, wordsIn } from "./ssrRendered.js";
import { nextTurn } from "./settle.js";

// What the place picker (D-47) says of a folder it shows: with nothing to choose, "No folders in here." for Copy to… and
// Move to…, which choose a folder (a folder of files alone has none), and "No files here." for Add from files; and for
// Add from files in a folder of more than 5,000 files, that the newest 300 of the first 5,000 are shown. The dialog is
// shown in place, as it is once open; the folder route is a stand-in answering `api.listing`.
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
vi.mock("vuetify", async (original) => ({ ...(await original()), useDisplay: () => ({ xs: ref(false), width: ref(1280) }) }));
const api = vi.hoisted(() => ({ listing: null }));
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({
  ...(await original()),
  filesApi: { list: async (botId, folder) => ({ path: folder, ...api.listing }) }
}));
const { orderPlaces } = await import("../../src/components/files/filePlaces.js");
const { default: MercbotPlacePicker } = await import("../../src/components/files/MercbotPlacePicker.vue");

const PLACES = orderPlaces([{ kind: "home", label: "Home files" }]);
const file = (name) => ({ path: `/files/shared/${name}`, size: 1024, modified: "2026-12-01T10:00:00Z" });

beforeEach(() => {
  api.listing = { entries: [], left: 0, partial: false };
});

/** The open picker's notes (`.mb-picker__note`) in `mode` at Home files, once its folder has come. */
async function notes(mode) {
  const { html } = await rendered(MercbotPlacePicker, { modelValue: true, mode, places: PLACES, start: "home", path: "/files/chat/budget.xlsx", from: "chat:9" }, async (setup) => {
    await nextTurn();
    expect(setup.current).toBeTruthy();
  }, { clientWidth: 1280 });
  return wordsIn(html, /class="mb-picker__note"/u);
}

describe("a folder with nothing to choose", () => {
  it("says No folders in here. for Move to… in a folder of files alone", async () => {
    api.listing = { entries: [file("menu.md"), file("list.md")], left: 0, partial: false };
    expect(await notes("move")).toEqual(["No folders in here."]);
  });

  it("says No files here. for Add from files in an empty folder", async () => {
    expect(await notes("add")).toEqual(["No files here."]);
  });
});

describe("Add from files in a folder of more than 5,000 files", () => {
  it("says the newest 300 of the first 5,000 found are shown", async () => {
    api.listing = { entries: [file("scan-5000.pdf")], left: 0, partial: true };
    expect(await notes("add")).toEqual(["This folder has more than 5,000 files; the newest 300 of the first 5,000 found are shown."]);
  });
});
