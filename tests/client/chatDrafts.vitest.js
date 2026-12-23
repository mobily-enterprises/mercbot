import { effectScope, nextTick } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stubGlobalForFile } from "./fileGlobals.js";
import { promiseSteps, nextTurn } from "./settle.js";

// Unsent messages, one per chat, kept on this device: each chat shows its own, an emptied one is forgotten, and a draft
// another window leaves (Ask Builder, D-185) shows at once. They're kept once typing pauses (400 ms), not with every
// key, or at once as the shell closes. The browser's storage is a stand-in that counts its writes; the clock is the
// test's.
const stored = new Map();
const listeners = new Set();
let writes = 0;
stubGlobalForFile("window", {
  localStorage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => { writes += 1; stored.set(key, value); } },
  addEventListener: (_name, listener) => listeners.add(listener),
  removeEventListener: (_name, listener) => listeners.delete(listener)
});
afterEach(() => {
  stored.clear();
  writes = 0;
  vi.useRealTimers();
});
const PAUSE = 400;
const { useDrafts } = await import("../../src/components/mercbot/useDrafts.js");

describe("a chat's draft", () => {
  it("is the open chat's own, kept on the device, and forgotten once emptied", async () => {
    vi.useFakeTimers();
    let open = "7";
    const scope = effectScope();
    const { currentDraft } = scope.run(() => useDrafts({ currentChatId: () => open }));
    currentDraft.value = "Pick up milk";
    open = "8";
    expect(currentDraft.value).toBe("");
    currentDraft.value = "See you at six";
    await vi.advanceTimersByTimeAsync(PAUSE);
    expect(JSON.parse(stored.get("mercbot.chatDrafts"))).toEqual({ 7: "Pick up milk", 8: "See you at six" });
    currentDraft.value = "";
    await vi.advanceTimersByTimeAsync(PAUSE);
    expect(JSON.parse(stored.get("mercbot.chatDrafts"))).toEqual({ 7: "Pick up milk" });
    scope.stop();
    expect(listeners.size).toBe(0);
  });

  it("of a chat the person no longer has is forgotten when the list loads; an archived chat's stays", async () => {
    vi.useFakeTimers();
    // Chat 9 was deleted, or the person left it, since its draft was kept; chat 15 is archived, which the list leaves out.
    stored.set("mercbot.chatDrafts", JSON.stringify({ 7: "Pick up milk", 9: "Never sent", 12: "Hidden chat's words", 15: "Archived chat's words" }));
    const asked = [];
    const archivedAmong = async (ids) => (asked.push(ids), ids.filter((id) => id === "15"));
    const scope = effectScope();
    const { drafts } = scope.run(() => useDrafts({ currentChatId: () => "7", listed: { chatIds: ["7", "8", "12"], archivedAmong } }));
    // The clock is held: the list's question answers in promise steps, never a timer.
    await promiseSteps();
    expect(drafts.value).toEqual({ 7: "Pick up milk", 12: "Hidden chat's words", 15: "Archived chat's words" });
    expect(asked, "one question, about the chats the list hasn't").toEqual([["9", "15"]]);
    await nextTick();
    await vi.advanceTimersByTimeAsync(PAUSE);
    expect(JSON.parse(stored.get("mercbot.chatDrafts"))).toEqual({ 7: "Pick up milk", 12: "Hidden chat's words", 15: "Archived chat's words" });
    scope.stop();
  });

  it("forgets the drafts of gone chats past the first hundred unlisted", async () => {
    // 150 drafts of chats the list leaves out: the first 100 are archived chats, the other 50 are gone.
    const ids = Array.from({ length: 150 }, (_, index) => String(1000 + index));
    stored.set("mercbot.chatDrafts", JSON.stringify(Object.fromEntries(ids.map((id) => [id, `Words for ${id}`]))));
    const asked = [];
    const archivedAmong = async (chatIds) => (asked.push(chatIds), chatIds.filter((id) => Number(id) < 1100));
    const scope = effectScope();
    const { drafts } = scope.run(() => useDrafts({ currentChatId: () => "1", listed: { chatIds: ["1"], archivedAmong } }));
    await nextTurn();
    expect(Object.keys(drafts.value)).toEqual(ids.slice(0, 100));
    expect(asked, "a hundred chats a question, in turn").toEqual([ids.slice(0, 100), ids.slice(100)]);
    scope.stop();
  });

  it("is kept when the server can't say which chats are archived, and nothing is asked when the list has every chat", async () => {
    stored.set("mercbot.chatDrafts", JSON.stringify({ 7: "Pick up milk", 9: "Maybe archived" }));
    let asked = 0;
    const failing = async () => { asked += 1; throw new Error("Bad gateway"); };
    const scope = effectScope();
    const { drafts } = scope.run(() => useDrafts({ currentChatId: () => "7", listed: { chatIds: ["7"], archivedAmong: failing } }));
    await nextTurn();
    expect(asked).toBe(1);
    expect(drafts.value).toEqual({ 7: "Pick up milk", 9: "Maybe archived" });
    scope.stop();
    const again = effectScope();
    again.run(() => useDrafts({ currentChatId: () => "7", listed: { chatIds: ["7", "9"], archivedAmong: failing } }));
    await nextTick();
    expect(asked).toBe(1);
    again.stop();
  });

  it("is kept once typing pauses, in one write for five keys, and at once as the shell closes", async () => {
    vi.useFakeTimers();
    const scope = effectScope();
    const { currentDraft } = scope.run(() => useDrafts({ currentChatId: () => "7" }));
    for (const typed of ["P", "Pi", "Pic", "Pick", "Pick "]) {
      currentDraft.value = typed;
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(writes).toBe(0);
    await vi.advanceTimersByTimeAsync(PAUSE);
    expect([writes, JSON.parse(stored.get("mercbot.chatDrafts"))]).toEqual([1, { 7: "Pick " }]);
    currentDraft.value = "Pick up";
    await nextTick();
    scope.stop();
    expect([writes, JSON.parse(stored.get("mercbot.chatDrafts"))]).toEqual([2, { 7: "Pick up" }]);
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
