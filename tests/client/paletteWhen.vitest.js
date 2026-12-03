import { afterEach, describe, expect, it, vi } from "vitest";
import { paletteEntries } from "../../src/components/mercbot/paletteEntries.js";

// A message the search palette found says when it was sent: minutes and hours within a day, and past that the days by
// the calendar where the person is, so "yesterday" is the day before today, never just "about 24 hours ago". The
// clock is the test's; the dates are the test machine's local ones.
afterEach(() => vi.useRealTimers());

/** What the palette says of a message sent at `sent`, read at `now` (both local). */
function when(now, sent) {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  const [row] = paletteEntries({
    needle: "tiles", me: "1", chats: [], bots: [], people: [], commands: [], apps: [], routines: [], files: [],
    messages: [{ id: "8", text: "kitchen tiles", chatName: "Kitchen", createdAt: sent.toISOString() }]
  });
  return row.secondary;
}

describe("when a found message was sent", () => {
  it("is in hours within a day", () => {
    expect(when(new Date(2026, 11, 3, 0, 30), new Date(2026, 11, 2, 9, 0))).toBe("In Kitchen · 16 h ago");
  });

  it("is two days ago for the day before yesterday, however few hours ago that was", () => {
    expect(when(new Date(2026, 11, 3, 0, 30), new Date(2026, 11, 1, 22, 0))).toBe("In Kitchen · 2 days ago");
  });

  it("is yesterday for the day before today, however many hours ago that was", () => {
    expect(when(new Date(2026, 11, 3, 23, 0), new Date(2026, 11, 2, 1, 0))).toBe("In Kitchen · yesterday");
  });
});
