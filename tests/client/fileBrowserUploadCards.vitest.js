import { beforeEach, describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// A file going up in the file browser has a card (the person, 28 Nov): its Cancel stops it and the card says it was
// cancelled; Try again sends it again, and its card goes once it has gone; Remove takes the card away. The browser is
// drawn with the upload under way or refused; each card is a stand-in that keeps what the browser gave it, its buttons
// pressed afterwards as UploadCard.vue's are (emitting cancel, retry, remove). The upload route is a stand-in that, as
// uploadFile.js does, fails "Cancelled." with `cancelled` once its signal is aborted.
const api = vi.hoisted(() => ({ send: null, sent: [], reported: [], cards: new Map() }));
vi.mock("@jskit-ai/shell-web/client/error", () => ({ useShellWebErrorRuntime: () => ({ report: (entry) => api.reported.push(entry.message) }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({
  ...(await original()),
  sendToFolder: async (botId, file, folder, chat, { signal }) => {
    api.sent.push([file.name, folder]);
    return api.send(file, signal);
  },
  filesApi: { places: async () => ({ places: [{ kind: "home" }] }), list: async (botId, folder) => ({ path: folder, entries: [] }) }
}));
vi.mock("../../src/components/apps/UploadCard.vue", async () => {
  const { defineComponent } = await import("vue");
  return {
    default: defineComponent({
      props: { name: { type: String, required: true }, size: { type: Number, default: null }, going: Boolean, percent: { type: Number, default: null }, problem: { type: String, default: "" } },
      emits: ["cancel", "retry", "remove"],
      setup(props, { emit }) {
        api.cards.set(props.name, { going: props.going, problem: props.problem, emit });
        return () => null;
      }
    })
  };
});
const { default: FileBrowser } = await import("../../src/components/files/FileBrowser.vue");

const cancelled = () => Object.assign(new Error("Cancelled."), { cancelled: true });
const tooBig = () => Object.assign(new Error("That file is too big to add."), { status: 413 });
/** An upload that goes on until its signal is aborted, then fails as a Cancel does. */
const untilCancelled = (file, signal) => new Promise((resolve, reject) => {
  signal.addEventListener("abort", () => reject(cancelled()));
});

beforeEach(() => {
  api.send = async (file) => ({ path: `/files/shared/${file.name}` });
  api.sent = [];
  api.reported = [];
  api.cards.clear();
});

/** The browser at Home files drawn once menu.md, chosen to upload, is as `ready(upload)` says: its state. */
async function uploading(ready) {
  const { setup } = await rendered(FileBrowser, {}, async (state) => {
    await vi.waitFor(() => expect(state.current).toBeTruthy());
    state.uploadChosen({ target: { files: [new File(["# Menu"], "menu.md")], value: "x" } });
    await vi.waitFor(() => expect(ready(state.uploads[0])).toBe(true));
  }, { clientWidth: 1280 });
  return setup;
}
/** Each card's file, whether it's going, and its problem. */
const cards = (setup) => setup.uploads.map((upload) => [upload.file.name, upload.going, upload.problem]);

describe("a file's card while it goes up", () => {
  it("says Cancelled. once the person presses Cancel, and says nothing was uploaded", async () => {
    api.send = untilCancelled;
    const setup = await uploading((upload) => upload.going);
    expect(api.cards.get("menu.md").going, "the card drawn going up").toBe(true);
    api.cards.get("menu.md").emit("cancel");
    await vi.waitFor(() => expect(setup.uploads[0].problem).not.toBe(""));
    expect([cards(setup), api.reported]).toEqual([[["menu.md", false, "Cancelled."]], []]);
  });
});

describe("a file's card once it didn't go up", () => {
  beforeEach(() => {
    api.send = async () => {
      throw tooBig();
    };
  });

  it("sends the file again on Try again, and takes its card away once it has gone", async () => {
    const setup = await uploading((upload) => Boolean(upload.problem));
    expect(api.cards.get("menu.md").problem, "the card drawn refused").toBe("That file is too big to add.");
    api.send = async (file) => ({ path: `/files/shared/${file.name}` });
    api.cards.get("menu.md").emit("retry");
    await vi.waitFor(() => expect(api.reported).toEqual(["Uploaded menu.md to Home files."]));
    expect([api.sent, cards(setup)]).toEqual([[["menu.md", "/files/shared"], ["menu.md", "/files/shared"]], []]);
  });

  it("takes its card away on Remove, sending nothing more", async () => {
    const setup = await uploading((upload) => Boolean(upload.problem));
    api.cards.get("menu.md").emit("remove");
    expect([cards(setup), api.sent, api.reported]).toEqual([[], [["menu.md", "/files/shared"]], []]);
  });
});
