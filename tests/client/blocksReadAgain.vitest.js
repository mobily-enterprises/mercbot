import { describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";

// The people the person blocked are read once per home (D-227); a read that failed is read again by the next screen
// that asks, so one failure doesn't leave blocked people's messages showing for the whole visit. The home's answer is a
// stand-in.
const blocked = vi.fn();
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { blocked: () => blocked() } }));
const { useBlocks } = await import("../../src/components/mercbot/useBlocks.js");

describe("the people the person blocked", () => {
  it("are read again by the next screen that asks after a failed read", async () => {
    setCurrentHome("rossi");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    blocked.mockRejectedValueOnce(Object.assign(new TypeError("Failed to fetch"), { status: 0 }));
    blocked.mockResolvedValueOnce({ blocked: ["7"] });
    const first = useBlocks();
    await vi.waitFor(() => expect(blocked).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(first.isBlocked("7")).toBe(false);
    const second = useBlocks();
    await vi.waitFor(() => expect(second.isBlocked("7")).toBe(true));
    expect(blocked).toHaveBeenCalledTimes(2);
  });
});
