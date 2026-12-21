import { ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Settings → Files (D-26, D-80): while the home's files move, the page rereads where they are every 2 seconds, until
// the move ends or the page closes. The storage route is a stand-in: a move that keeps running, and a reread that
// answers only when the test says.
const reads = vi.hoisted(() => ({ count: 0, pending: [] }));
const MOVING = { kind: "mercbot", driveAccounts: [], move: { status: "running", from: { kind: "mercbot", label: "Mercbot" }, to: { kind: "webdav", label: "Nextcloud" }, done: 1, total: 4 } };
vi.mock("../../src/components/mercbot/filesApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  storageApi: {
    get: ({ fresh = false } = {}) => {
      reads.count += 1;
      if (fresh) return Promise.resolve(MOVING);
      return new Promise((resolve) => reads.pending.push(() => resolve(MOVING)));
    }
  }
}));
vi.mock("../../src/components/mercbot/homesApi.js", () => ({ useHomes: () => ({ current: ref({ name: "Rossi family" }), manages: ref(true), load: async () => {} }) }));

const { default: MercbotSettingsFiles } = await import("../../src/components/mercbot/MercbotSettingsFiles.vue");

// The answers waiting, taken in: the clock is the test's, so nothing else moves.
const settle = () => vi.advanceTimersByTimeAsync(0);

afterEach(() => vi.useRealTimers());

describe("a move of the home's files in Settings → Files", () => {
  it("stops rereading once the page closes, even while a reread was still answering", async () => {
    vi.useFakeTimers();
    const page = bareMount(MercbotSettingsFiles);
    await settle();
    expect(reads.count, "the page's first look").toBe(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(reads.count, "the first reread, still answering").toBe(2);
    page.unmount();
    reads.pending.shift()();
    await settle();
    await vi.advanceTimersByTimeAsync(10000);
    expect(reads.count).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
  });
});
