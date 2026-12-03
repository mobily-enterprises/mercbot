import { describe, expect, it } from "vitest";
import { ONBOARDING_TIMING } from "../../src/components/mercbot/chatsApi.js";

// The welcome chat's own pauses (ONBOARDING_TIMING, before each step that doesn't wait on the person) are only there so
// each line arrives as a person reads, never to make them wait: the first walk found ~21 s of them before a new person
// could ask for anything (UX pass). The greeting, the name taken, the rename, "a bit about me" come after 1.5 s each, and
// the two explaining steps after 2.5 s; the reminder after three quiet minutes and the typing of a bot's first chat
// stay as they were.
describe("the welcome chat's pauses", () => {
  it("are 1.5 s before each short step and 2.5 s before each explaining one, 11 s in all", () => {
    const welcome = ["start", "confirm", "rename", "about", "connect", "settle"];
    expect(welcome.map((step) => ONBOARDING_TIMING[step].delay)).toEqual([1500, 1500, 1500, 1500, 2500, 2500]);
    expect(welcome.reduce((total, step) => total + ONBOARDING_TIMING[step].delay, 0)).toBe(11000);
  });

  it("keep the reminder after three quiet minutes and a bot's first chat's typing", () => {
    expect([ONBOARDING_TIMING["await-nudge"].delay, ONBOARDING_TIMING["intro-greet"].delay, ONBOARDING_TIMING["intro-ask"].delay]).toEqual([180000, 2500, 1500]);
  });
});
