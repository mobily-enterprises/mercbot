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
    list: async () => [],
    start: async ({ data }) => { asked.push(["start", data]); return "act-1"; },
    update: async (id, data) => asked.push(["update", id, data]),
    end: async (id, data) => asked.push(["end", id, data])
  });
  return asked;
}
const titleOf = () => "Trip plans";

afterEach(() => configurePhoneActivities(null));

describe("the phone app's Live Activity", () => {
  it("ends the activities a page before this one left running (a restart, a live update) as it starts, before any new one", async () => {
    const asked = [];
    configurePhoneActivities({
      available: true,
      supported: async () => true,
      list: async () => [
        { id: "old-1", state: "active", startedAt: 1, data: { title: "Trip plans", step: "Booking the train" }, pushToken: "" },
        { id: "old-2", state: "active", startedAt: 2, data: { title: "Invoices", step: "Working…" }, pushToken: "t" }
      ],
      start: async ({ data }) => { asked.push(["start", data]); return "act-1"; },
      update: async (id, data) => asked.push(["update", id, data]),
      end: async (id, data) => asked.push(["end", id, data])
    });
    await followChatWork({ work: { 7: "Reading the timetable" }, titleOf, now: 0 });
    await followChatWork({ work: { 7: "Reading the timetable" }, titleOf, now: LONG_WORK_MS });
    expect(asked).toEqual([
      ["end", "old-1", { title: "Trip plans", step: "Done" }],
      ["end", "old-2", { title: "Invoices", step: "Done" }],
      ["start", { title: "Trip plans", step: "Reading the timetable" }]
    ]);
  });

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
    await followChatWork({ work: { 7: "Thinking" }, titleOf, now: LONG_WORK_MS - 1 });
    await followChatWork({ work: {}, titleOf, now: LONG_WORK_MS });
    expect(asked).toEqual([]);
  });

  // The shell looks when a step changes and every 15 s (MercbotShell.vue), so looks overlap while the phone answers: a
  // second start would leave an activity on the Lock Screen that nothing ends, and work that ended while its activity
  // was starting would leave that one there too.
  it("starts one activity however many looks overlap, and ends it when the work ended while it was starting", async () => {
    const asked = [];
    let started = 0;
    configurePhoneActivities({
      available: true,
      supported: async () => true,
      start: async ({ data }) => { started += 1; asked.push(["start", `act-${started}`, data]); return `act-${started}`; },
      update: async (id, data) => asked.push(["update", id, data]),
      end: async (id, data) => asked.push(["end", id, data])
    });
    await followChatWork({ work: { 7: "Reading the timetable" }, titleOf, now: 0 });
    await Promise.all([
      followChatWork({ work: { 7: "Reading the timetable" }, titleOf, now: LONG_WORK_MS }),
      followChatWork({ work: { 7: "Booking the train" }, titleOf, now: LONG_WORK_MS + 1 }),
      followChatWork({ work: {}, titleOf, now: LONG_WORK_MS + 2 })
    ]);
    expect(asked).toEqual([
      ["start", "act-1", { title: "Trip plans", step: "Reading the timetable" }],
      ["update", "act-1", { title: "Trip plans", step: "Booking the train" }],
      ["end", "act-1", { title: "Trip plans", step: "Done" }]
    ]);
  });

  // On the web JSKIT's liveActivities is there but not available: nothing is asked of it, not even the left-over list.
  it("does nothing on the web", async () => {
    const asked = [];
    const record = (name) => async (...args) => { asked.push(name, ...args); return []; };
    configurePhoneActivities({ available: false, supported: record("supported"), list: record("list"), start: record("start"), update: record("update"), end: record("end") });
    await followChatWork({ work: { 7: "Thinking" }, titleOf, now: 0 });
    await followChatWork({ work: { 7: "Thinking" }, titleOf, now: LONG_WORK_MS * 2 });
    await followChatWork({ work: {}, titleOf, now: LONG_WORK_MS * 3 });
    expect(asked).toEqual([]);
  });
});
