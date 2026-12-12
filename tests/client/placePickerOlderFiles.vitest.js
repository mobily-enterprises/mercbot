import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { bareMount } from "./bareMount.js";
import { rendered, textOf } from "./ssrRendered.js";

// Add from files in a folder the server listed only the newest 300 files of (D-47): the picker says the older ones aren't
// shown, never showing the newest as the whole folder, and its Find searches the whole folder on the server once the
// person pauses typing (PLACE_SEARCH_PAUSE_MS, on the test's clock), so an old file can be added too. The dialog is shown
// in place, as it is once open; the folder route is a stand-in that answers the newest two files with two left out, and
// a search with the one old file it finds.
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
vi.mock("vuetify", async (original) => ({ ...(await original()), useDisplay: () => ({ xs: ref(false), width: ref(1280) }) }));
const asked = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({
  ...(await original()),
  filesApi: {
    list: async (botId, folder, chat, q = "") => {
      asked.push([folder, q]);
      return q
        ? { path: folder, entries: [{ path: `${folder}/receipt-2019.pdf`, size: 2048, modified: "2019-03-01T10:00:00Z" }], left: 0, partial: false }
        : { path: folder, entries: [{ path: `${folder}/Old`, folder: true }, { path: `${folder}/newest.pdf`, size: 1024, modified: "2026-12-01T10:00:00Z" }], left: 2, partial: false };
    }
  }
}));

const { PLACE_SEARCH_PAUSE_MS, orderPlaces } = await import("../../src/components/files/filePlaces.js");
const { default: MercbotPlacePicker } = await import("../../src/components/files/MercbotPlacePicker.vue");

const PLACES = orderPlaces([{ kind: "home", label: "Home files" }]);
const names = (html) => [...html.matchAll(/class="mb-picker__name">([^<]*)</gu)].map(([, name]) => name);

beforeEach(() => {
  asked.length = 0;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => vi.useRealTimers());

/** The open picker adding files at Home files, after `drive` has worked its state. */
const picker = (drive = async () => {}) => rendered(MercbotPlacePicker, { modelValue: true, mode: "add", places: PLACES, start: "home" }, async (setup) => {
  await vi.waitFor(() => expect(setup.current).toBeTruthy());
  await drive(setup);
}, { clientWidth: 1280 });

describe("Add from files in a folder with older files left out", () => {
  it("says the older ones aren't shown, with Find for them", async () => {
    const { html } = await picker();
    expect(names(html)).toEqual(["Old", "newest.pdf"]);
    expect(textOf(html)).toContain("The newest 300 are shown; 2 older ones aren't. Find searches them all.");
    expect(textOf(html)).toContain("Find in Home files");
  });

  it("finds an older file in the whole folder, on the server, once the person pauses typing", async () => {
    // Mounted with its whole life (the server render runs no watcher), its own refs read as the template reads them.
    const picker = bareMount(MercbotPlacePicker, { modelValue: true, mode: "add", places: PLACES, start: "home" });
    await vi.waitFor(() => expect(picker.setup.current).toBeTruthy());
    picker.setup.findText = "receipt";
    await vi.advanceTimersByTimeAsync(PLACE_SEARCH_PAUSE_MS - 1);
    expect(asked).toEqual([["/files/shared", ""]]);
    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => expect(asked).toEqual([["/files/shared", ""], ["/files/shared", "receipt"]]));
    await vi.waitFor(() => expect(picker.setup.files.map((entry) => entry.path)).toEqual(["/files/shared/receipt-2019.pdf"]));
    expect([picker.setup.folders.map((entry) => entry.path), picker.setup.leftOut]).toEqual([["/files/shared/Old"], ""]);
    picker.unmount();
  });
});
