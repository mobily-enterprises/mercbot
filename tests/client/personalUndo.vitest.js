import { describe, expect, it } from "vitest";
import { undoShownTo } from "../../src/components/mercbot/botUndo.js";

// A change a bot made at once for the person who asked (roomTools.js): a shared change's Undo is anyone's in the room, but
// a personal one's (pin, mute, put away, mark read: op "place") is only theirs, since it would change whoever pressed it.
describe("whose Undo a bot's change line shows", () => {
  const line = (undo, forUserId) => ({ body: { text: "Pinned Garden plans", undo, ...(forUserId ? { forUserId } : {}) } });
  const place = { op: "place", chatId: "4", changes: { pinned: false } };

  it("shows a personal change's Undo to the person it was made for alone", () => {
    expect([undoShownTo(line(place, "7"), "7"), undoShownTo(line(place, "7"), "9"), undoShownTo(line(place), "9")]).toEqual([place, null, null]);
  });

  it("shows a shared change's Undo to everyone in the room", () => {
    const rename = { op: "rename", chatId: "4", title: "Garden" };
    expect([undoShownTo(line(rename), "9"), undoShownTo({ body: { text: "Hello" } }, "9")]).toEqual([rename, null]);
  });
});
