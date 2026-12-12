import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// Dragging a file onto a place in the file browser (D-47, D-130): nothing is dropped into an archived chat, which is
// read-only, or into Database files, which belong to their table's records. Over either, the drag isn't taken (no
// preventDefault, so the browser shows it can't drop), the place doesn't say Move to or Copy to, and the drop sends
// nothing; onto a chat in use it moves the file there. The browser is mounted with its whole life; the file routes
// are stand-ins.
const api = vi.hoisted(() => ({ sent: [] }));
vi.mock("vuetify", async () => {
  const { ref } = await import("vue");
  return { useDisplay: () => ({ xs: ref(false), width: ref(1280) }) };
});
vi.mock("@jskit-ai/shell-web/client/error", () => ({ useShellWebErrorRuntime: () => ({ report() {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({
  ...(await original()),
  filesApi: {
    places: async () => ({ places: [
      { kind: "home" },
      { kind: "chat", chatId: "20", title: "Garden", private: false, direct: null, archived: false },
      { kind: "chat", chatId: "21", title: "Old trip", private: true, direct: null, archived: true }
    ] }),
    list: async (botId, folder) => ({ path: folder, entries: [FILE] }),
    move: async (botId, from, to) => {
      api.sent.push(["move", from, to]);
      return { path: to };
    },
    transfer: async (request) => {
      api.sent.push(["transfer", request.mode, request.to]);
      return { path: `${request.to.folder}/budget.xlsx` };
    }
  }
}));
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotDialogFrame.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotFileViewer.vue", () => none);
vi.mock("../../src/components/apps/UploadCard.vue", () => none);
vi.mock("../../src/components/files/MercbotPlacePicker.vue", () => none);
const { default: FileBrowser } = await import("../../src/components/files/FileBrowser.vue");

const FILE = { path: "/files/shared/budget.xlsx", size: 2048, modified: "2026-11-20T10:00:00Z" };

beforeEach(() => {
  api.sent = [];
});

/** A drag event with no key held, counting its preventDefault. */
function dragEvent() {
  const event = { ctrlKey: false, altKey: false, prevented: 0, dataTransfer: { setData() {} } };
  event.preventDefault = () => { event.prevented += 1; };
  return event;
}

/** What dragging budget.xlsx from Home files over the place `key` and dropping it did: preventDefaults, `over`, and what was sent. */
async function dragOnto(key) {
  const browser = bareMount(FileBrowser, {});
  await vi.waitFor(() => expect(browser.setup.current).toBeTruthy());
  const place = browser.setup.places.find((item) => item.key === key);
  browser.setup.startDrag(dragEvent(), FILE);
  const over = dragEvent();
  browser.setup.dragOver(over, place);
  const shown = browser.setup.over;
  const dropped = dragEvent();
  browser.setup.drop(dropped, place);
  await promiseSteps();
  browser.unmount();
  return { prevented: [over.prevented, dropped.prevented], over: shown, sent: api.sent };
}

describe("dragging a file from Home files onto a place", () => {
  it("drops nothing into an archived chat", async () => {
    expect(await dragOnto("chat:21")).toEqual({ prevented: [0, 0], over: null, sent: [] });
  });

  it("drops nothing into Database files", async () => {
    expect(await dragOnto("db")).toEqual({ prevented: [0, 0], over: null, sent: [] });
  });

  it("moves it into a chat in use, its place saying Move to as it's dragged over", async () => {
    expect(await dragOnto("chat:20")).toEqual({
      prevented: [1, 1],
      over: { key: "chat:20", mode: "move" },
      sent: [["transfer", "move", { place: { kind: "chat", chatId: "20" }, folder: "/files/chat" }]]
    });
  });
});
