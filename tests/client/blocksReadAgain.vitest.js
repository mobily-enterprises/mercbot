import { afterEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";

// The people the person blocked are read once per home (D-227); a read that failed is read again by the next screen
// that asks, so one failure doesn't leave blocked people's messages showing for the whole visit. The home's answer is a
// stand-in.
const blocked = vi.fn();
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { blocked: () => blocked() } }));
const { useBlocks } = await import("../../src/components/mercbot/useBlocks.js");

describe("the people the person blocked", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("are read again by the next screen that asks after a failed read", async () => {
    setCurrentHome("rossi");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failure = Object.assign(new TypeError("Failed to fetch"), { status: 0 });
    blocked.mockRejectedValueOnce(failure);
    blocked.mockResolvedValueOnce({ blocked: ["7"] });
    const first = useBlocks();
    // The failed read has settled once it says so.
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(
      "The people you blocked couldn't be read; their messages show until the page reads them again.",
      failure
    ));
    expect(first.isBlocked("7")).toBe(false);
    const second = useBlocks();
    await vi.waitFor(() => expect(second.isBlocked("7")).toBe(true));
    expect(blocked).toHaveBeenCalledTimes(2);
  });
});
