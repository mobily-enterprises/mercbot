import { describe, expect, it } from "vitest";
import { leavesForOwnChat, ownChatMaker, placeOf, unnamedChatShown } from "../../src/components/mercbot/amazingPlaces.js";

// Amazing mode's places (D-322, the plan's 3.14): Mercbot's own chat is home, made the first time it's wanted (G-3); a
// room, another bot's den and a quiet corner with a person are places of their own, which never pull the person back to
// Mercbot's chat (G-4).
const MAIN = "1";
const own = { id: "10", directBotId: "1", bots: [{ botId: 1 }] };
const den = { id: "11", directBotId: "2", bots: [{ botId: 2 }] };
const quiet = { id: "12", directPerson: { userId: "8", name: "Anna Rossi" } };
const room = { id: "13", title: "Launch party", kind: "public" };
const appChat = { id: "14", botAppId: "5" };

describe("Amazing mode's places", () => {
  it("are Mercbot's own chat, another bot's den, a person's quiet corner, a room, or none", () => {
    expect([own, den, quiet, room, appChat, null].map((chat) => placeOf(chat, MAIN))).toEqual(["own", "den", "quiet", "room", "", ""]);
  });

  it("keep a room, a den or a quiet corner the person went to, whatever the list does", () => {
    expect([room, den, quiet].map((chat) => leavesForOwnChat({ chat, addressed: true, mainBotId: MAIN }))).toEqual([false, false, false]);
  });

  it("show Mercbot's chat when the person chose none, never the list's first, whose news opening it would mark read", () => {
    const chats = [room, den, own];
    expect([
      unnamedChatShown({ amazing: true, chats, mainBotId: MAIN, firstInList: room.id }),
      unnamedChatShown({ amazing: true, chats: [room, den], mainBotId: MAIN, firstInList: room.id }),
      unnamedChatShown({ amazing: false, chats, mainBotId: MAIN, firstInList: room.id })
    ]).toEqual([own.id, "", room.id]);
  });

  it("send the person to Mercbot's chat from a chat with no place of its own, or when they chose none", () => {
    expect([
      leavesForOwnChat({ chat: appChat, addressed: true, mainBotId: MAIN }),
      leavesForOwnChat({ chat: room, addressed: false, mainBotId: MAIN }),
      leavesForOwnChat({ chat: null, addressed: false, mainBotId: MAIN }),
      leavesForOwnChat({ chat: own, addressed: false, mainBotId: MAIN })
    ]).toEqual([true, true, true, false]);
  });
});

describe("Mercbot's own chat", () => {
  it("is the one the person has, none made", async () => {
    const made = [];
    const ownChat = ownChatMaker(async (botId) => { made.push(botId); return { id: "99" }; });
    expect((await ownChat([room, own, den], MAIN)).id).toBe("10");
    expect(made).toEqual([]);
  });

  it("is made with the main bot when the person has none, once however often it's asked meanwhile", async () => {
    const made = [];
    let answer;
    const ownChat = ownChatMaker((botId) => { made.push(botId); return new Promise((resolve) => { answer = resolve; }); });
    const asked = [ownChat([room, den], 1), ownChat([room, den, quiet], 1)];
    answer({ id: "20", directBotId: "1" });
    expect((await Promise.all(asked)).map((chat) => chat.id)).toEqual(["20", "20"]);
    expect(made).toEqual(["1"]);
  });

  it("is asked for again after a failed try", async () => {
    let tries = 0;
    const ownChat = ownChatMaker(async () => {
      tries += 1;
      if (tries === 1) throw new Error("offline");
      return { id: "21" };
    });
    await expect(ownChat([], MAIN)).rejects.toThrow("offline");
    expect((await ownChat([], MAIN)).id).toBe("21");
  });
});
