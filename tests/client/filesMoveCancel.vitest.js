import { ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { rendered, textOf } from "./ssrRendered.js";

// Settings → Files while the home's files move (D-80): an owner's Cancel says it's cancelling as soon as it's pressed,
// and a second press while the first is on its way sends nothing more. The storage routes are stand-ins: the read never
// answers (the test shows the move itself), and Cancel waits until the test answers it; v-pending is a browser's.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
vi.mock("../../src/components/mercbot/homesApi.js", () => ({ useHomes: () => ({ current: ref({ name: "Rossi family" }), manages: ref(true), load: async () => {} }) }));
const held = vi.hoisted(() => ({ calls: [] }));
vi.mock("../../src/components/mercbot/filesApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  storageApi: {
    get: () => new Promise(() => {}),
    cancelMove: () => new Promise((resolve, reject) => held.calls.push({ resolve, reject }))
  }
}));
const { default: MercbotSettingsFiles } = await import("../../src/components/mercbot/MercbotSettingsFiles.vue");

const MOVING = {
  kind: "mercbot",
  driveAccounts: [],
  webdav: true,
  move: { status: "running", stage: "copying", from: { kind: "mercbot", label: "Mercbot" }, to: { kind: "webdav", label: "the home's own storage" }, files: 10, filesDone: 2, bytes: 1000, bytesDone: 200 }
};

afterEach(() => {
  held.calls = [];
});

describe("a move's Cancel in Settings → Files", () => {
  it("says Cancelling… as soon as it's pressed", async () => {
    const { html } = await rendered(MercbotSettingsFiles, {}, (setup) => {
      setup.show(MOVING);
      setup.cancelMove();
    });
    const pill = [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/gu)].map(([, inside]) => textOf(inside)).find((words) => words.startsWith("Cancel"));
    expect(pill).toBe("Cancelling…");
  });

  it("sends one cancel for two presses, and takes a press again once it's answered", async () => {
    const page = bareMount(MercbotSettingsFiles);
    page.setup.show(MOVING);
    const first = page.setup.cancelMove();
    page.setup.cancelMove();
    expect(held.calls.length).toBe(1);
    held.calls[0].reject(Object.assign(new Error("Failed to fetch"), { status: 0 }));
    await first;
    page.setup.cancelMove();
    expect(held.calls.length).toBe(2);
    page.unmount();
  });
});
