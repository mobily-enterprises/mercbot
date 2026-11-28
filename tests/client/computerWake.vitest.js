import { describe, expect, it } from "vitest";
import { afterStateChange } from "../../src/components/mercbot/computerApi.js";

// What a live view does as its computer's state changes (the person, 28 Nov: a failed wake stayed on "Starting the
// desktop…"): a wake that ends asleep with its reason failed, and nothing wakes it again by itself; a computer that
// stopped while shown is woken again, as before.
describe("a live view as its computer's state changes", () => {
  it("shows a wake that ended asleep with its reason as failed", () => {
    expect(afterStateChange("waking", "asleep", "The bot's browser didn't start.", false)).toBe("failed");
  });

  it("wakes a computer that stopped while shown, unless a failure is showing", () => {
    expect(afterStateChange("awake", "asleep", "", false)).toBe("wake");
    expect(afterStateChange("waking", "asleep", "", false), "a wake ended with no reason: tried again").toBe("wake");
    expect(afterStateChange("awake", "asleep", "", true)).toBe("");
  });

  it("does nothing as a computer starts, wakes or stays asleep", () => {
    expect(afterStateChange("asleep", "waking", "", false)).toBe("");
    expect(afterStateChange("waking", "awake", "", false)).toBe("");
    expect(afterStateChange(undefined, "asleep", "", false)).toBe("");
    expect(afterStateChange("asleep", "asleep", "Old reason.", false)).toBe("");
  });
});
