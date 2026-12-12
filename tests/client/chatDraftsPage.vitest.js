import { effectScope } from "vue";
import { afterEach, describe, expect, it } from "vitest";
import { promiseSteps } from "./settle.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// The drafts of chats gone from the list are checked against the person's archived chats as the list loads, at most a
// page of them (100, the archived chats' page) each time, in one question: a device with 150 such drafts asks about the
// first 100 and keeps the other 50 unasked until a later load. The browser's storage is a stand-in; the archived chats'
// question is a stand-in that answers none of them archived and records what it was asked.
const stored = new Map();
stubGlobalForFile("window", {
  localStorage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) },
  addEventListener: () => {},
  removeEventListener: () => {}
});
afterEach(() => stored.clear());
const { useDrafts } = await import("../../src/components/mercbot/useDrafts.js");

/** Chat ids from `from`, `count` of them. */
const ids = (from, count) => Array.from({ length: count }, (_, at) => String(from + at));

describe("drafts of chats gone from the list", () => {
  it("are asked about 100 at a time, in one question, the rest kept unasked", async () => {
    const unlisted = ids(1001, 150);
    stored.set("mercbot.chatDrafts", JSON.stringify(Object.fromEntries(["7", ...unlisted].map((id) => [id, `Draft ${id}`]))));
    const asked = [];
    const archivedAmong = async (chatIds) => { asked.push(chatIds); return []; };
    const scope = effectScope();
    const { drafts } = scope.run(() => useDrafts({ currentChatId: () => "7", listed: { chatIds: ["7"], archivedAmong } }));
    await promiseSteps();
    expect([asked, Object.keys(drafts.value)]).toEqual([[ids(1001, 100)], ["7", ...ids(1101, 50)]]);
    scope.stop();
  });
});
