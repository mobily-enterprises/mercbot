import { afterEach, describe, expect, it } from "vitest";
import { LONG_WORK_MS, configurePhoneActivities, followChatWork } from "../../src/components/mercbot/phoneActivities.js";

// The phone app's Live Activity for a long piece of a bot's work (phoneActivities.js): it starts once a bot has worked in
// a chat for a minute, follows each new step, and ends with the work; never for short work, and never on the web. A
// stand-in for JSKIT's mobile.liveActivities records what it was asked; the time is the test's own.
function iphone() {
  const asked = [];
  configurePhoneActivities({
    available: true,
    supported: async () => true,
    start: async ({ data }) => { asked.push(["start", data]); return "act-1"; },
    update: async (id, data) => asked.push(["update", id, data]),
    end: async (id, data) => asked.push(["end", id, data])
  });
  return asked;
}
const titleOf = () => "Trip plans";

afterEach(() => configurePhoneActivities(null));

describe("the phone app's Live Activity", () => {
  it("starts after a minute of work, follows each new step, and ends with the work", async () => {
    const asked = iphone();
    await followChatWork({ work: { 7: "Reading the timetable" }, titleOf, now: 0 });
    await followChatWork({ work: { 7: "Reading the timetable" }, titleOf, now: LONG_WORK_MS });
    await followChatWork({ work: { 7: "Booking the train" }, titleOf, now: LONG_WORK_MS + 5_000 });
    await followChatWork({ work: {}, titleOf, now: LONG_WORK_MS + 9_000 });
    expect(asked).toEqual([
      ["start", { title: "Trip plans", step: "Reading the timetable" }],
      ["update", "act-1", { title: "Trip plans", step: "Booking the train" }],
      ["end", "act-1", { title: "Trip plans", step: "Done" }]
    ]);
  });

  it("shows no step on the Lock Screen to a person who hides message text: only the chat and that it's working", async () => {
    const asked = iphone();
    const textShown = async () => false;
    await followChatWork({ work: { 7: "Reading the timetable" }, titleOf, now: 0, textShown });
    await followChatWork({ work: { 7: "Reading the timetable" }, titleOf, now: LONG_WORK_MS, textShown });
    await followChatWork({ work: { 7: "Booking the train" }, titleOf, now: LONG_WORK_MS + 5_000, textShown });
    await followChatWork({ work: {}, titleOf, now: LONG_WORK_MS + 9_000, textShown });
    expect(asked).toEqual([
      ["start", { title: "Trip plans", step: "Working…" }],
      ["end", "act-1", { title: "Trip plans", step: "Done" }]
    ]);
  });

  it("never starts for work shorter than a minute", async () => {
    const asked = iphone();
    await followChatWork({ work: { 7: "Thinking" }, titleOf, now: 0 });
    await followChatWork({ work: {}, titleOf, now: LONG_WORK_MS - 1 });
    expect(asked).toEqual([]);
  });

  it("does nothing on the web", async () => {
    await expect(followChatWork({ work: { 7: "Thinking" }, titleOf, now: LONG_WORK_MS * 2 })).resolves.toBeUndefined();
  });
});
