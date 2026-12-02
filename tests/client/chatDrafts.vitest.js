import { effectScope, nextTick } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

// Unsent messages, one per chat, kept on this device: each chat shows its own, an emptied one is forgotten, and a draft
// another window leaves (Ask Builder, D-185) shows at once. The browser's storage is a stand-in.
const stored = new Map();
const listeners = new Set();
vi.stubGlobal("window", {
  localStorage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) },
  addEventListener: (_name, listener) => listeners.add(listener),
  removeEventListener: (_name, listener) => listeners.delete(listener)
});
afterEach(() => stored.clear());
const { useDrafts } = await import("../../src/components/mercbot/useDrafts.js");

describe("a chat's draft", () => {
  it("is the open chat's own, kept on the device, and forgotten once emptied", async () => {
    let open = "7";
    const scope = effectScope();
    const { currentDraft } = scope.run(() => useDrafts({ currentChatId: () => open }));
    currentDraft.value = "Pick up milk";
    open = "8";
    expect(currentDraft.value).toBe("");
    currentDraft.value = "See you at six";
    await nextTick();
    expect(JSON.parse(stored.get("mercbot.chatDrafts"))).toEqual({ 7: "Pick up milk", 8: "See you at six" });
    currentDraft.value = "";
    await nextTick();
    expect(JSON.parse(stored.get("mercbot.chatDrafts"))).toEqual({ 7: "Pick up milk" });
    scope.stop();
    expect(listeners.size).toBe(0);
  });

  it("shows a draft another window left in the chat at once", () => {
    const scope = effectScope();
    const { currentDraft } = scope.run(() => useDrafts({ currentChatId: () => "7" }));
    stored.set("mercbot.chatDrafts", JSON.stringify({ 7: "Ask Builder: add a due date" }));
    for (const listener of listeners) listener({ key: "mercbot.chatDrafts" });
    expect(currentDraft.value).toBe("Ask Builder: add a due date");
    scope.stop();
  });
});
