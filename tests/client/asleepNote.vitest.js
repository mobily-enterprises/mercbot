import { describe, expect, it } from "vitest";
import { asleepBots, asleepNotes, withAsleepNotes } from "../../src/components/mercbot/asleepNote.js";

// Sleeping bots in a chat whose bots don't join in (D-174): Chat details marks them, and the timeline says so once under
// the person's first message a sleeping bot left unanswered.

const T0 = Date.parse("2026-12-01T10:00:00Z");
const at = (minutes) => new Date(T0 + minutes * 60000).toISOString();
const chat = {
  botsJoinIn: false,
  directBotId: null,
  people: [{ userId: "1" }, { userId: "2" }],
  bots: [{ botId: "7", name: "Twiddle" }, { botId: "8", name: "Chorus" }]
};
const mine = (id, minutes, text, extra = {}) => ({ id, role: "user", authorUserId: "1", createdAt: at(minutes), body: { text, ...extra } });
const twiddle = (id, minutes) => ({ id, role: "bot", authorBotId: "7", createdAt: at(minutes), body: { text: "Sure.", answers: id - 1 } });

describe("asleepBots", () => {
  it("marks a bot asleep 30 minutes after its latest reply to a person, only with the switch off and several people", () => {
    const messages = [mine(1, 0, "<@bot:7> hi"), twiddle(2, 1)];
    expect([...asleepBots(chat, messages, T0 + 30 * 60000)]).toEqual(["8"]);
    expect([...asleepBots(chat, messages, T0 + 31 * 60000)]).toEqual(["7", "8"]);
    expect([...asleepBots({ ...chat, botsJoinIn: true }, messages, T0 + 31 * 60000)]).toEqual([]);
    expect([...asleepBots({ ...chat, people: [{ userId: "1" }] }, messages, T0 + 31 * 60000)]).toEqual([]);
    expect([...asleepBots({ ...chat, bots: [{ botId: "7", name: "Twiddle", archived: true }] }, messages, T0 + 31 * 60000)]).toEqual([]);
  });
});

describe("asleepNotes", () => {
  it("notes the sleeping bot once, under the first message of the person's that calls no bot", () => {
    const messages = [mine(1, 0, "<@bot:7> hi"), twiddle(2, 1), mine(3, 10, "and Sunday?"), mine(4, 40, "and Monday?"), mine(5, 41, "and Tuesday?")];
    expect([...asleepNotes(chat, messages, "1")]).toEqual([["4", "Twiddle"]]);
    expect([...asleepNotes(chat, messages, "2")], "not under another person's messages").toEqual([]);
    expect([...asleepNotes({ ...chat, botsJoinIn: true }, messages, "1")]).toEqual([]);
  });

  it("says nothing under a message that calls a bot, and once more after the bot woke and slept again", () => {
    const calling = [
      mine(1, 0, "<@bot:7> hi"), twiddle(2, 1),
      mine(3, 40, "Twiddle, and Monday?"), mine(4, 40, "<@everyone> later"), mine(5, 40, "yes", { replyTo: { id: "2", botId: "7" } })
    ];
    expect([...asleepNotes(chat, calling, "1")]).toEqual([]);
    const twice = [mine(1, 0, "<@bot:7> hi"), twiddle(2, 1), mine(3, 40, "and Monday?"), mine(4, 41, "<@bot:7> back"), twiddle(5, 42), mine(6, 80, "and Friday?")];
    expect([...asleepNotes(chat, twice, "1")]).toEqual([["3", "Twiddle"], ["6", "Twiddle"]]);
  });

  it("says nothing under a message saying \"bots\" as a word, which wakes every bot (D-316); \"robots\" calls none", () => {
    const messages = [mine(1, 0, "<@bot:7> hi"), twiddle(2, 1), mine(3, 40, "Hey bots, you there?"), mine(4, 41, "robots?")];
    expect([...asleepNotes(chat, messages, "1")]).toEqual([["4", "Twiddle"]]);
  });
});

describe("withAsleepNotes", () => {
  it("puts each note right after its message, as an item of its own", () => {
    const messages = [mine(1, 0, "<@bot:7> hi"), twiddle(2, 1), mine(3, 40, "and Monday?")];
    expect(withAsleepNotes(messages, chat, messages, "1").map((item) => [item.id, item.kind, item.body.text])).toEqual([
      [1, undefined, "<@bot:7> hi"], [2, undefined, "Sure."], [3, undefined, "and Monday?"],
      ["asleep-3", "asleep-note", "Twiddle is asleep. @Twiddle to wake it up."]
    ]);
  });
});
