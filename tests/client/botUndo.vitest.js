import { describe, expect, it } from "vitest";
import { FOLDER_IN_USE, undoBotChange } from "../../src/components/mercbot/botUndo.js";

// The Undo of a room or file change a bot made at once (botUndo.js): each goes back through the route Classic's own
// command uses, with the line's own values, and answers the chat as that route answers it (null for a file). The
// server's rule for each change is roomTools.integration.test.js's; this is the page's mapping of a line to its route.
// The routes are stand-ins that note each call and answer a chat of their own.

/** Stand-in chats and files routes, each call noted in `calls` as [route, ...arguments]. */
function routes({ listed = [] } = {}) {
  const calls = [];
  const chat = { id: "4", title: "Kitchen" };
  const noted = (name, answer) => async (...args) => {
    calls.push([name, ...args]);
    return answer;
  };
  const chats = {
    changePlace: noted("changePlace", { chat }),
    rename: noted("rename", { chat }),
    setJoinIn: noted("setJoinIn", { chat }),
    addBot: noted("addBot", { chat }),
    chooseLeader: noted("chooseLeader", { chat })
  };
  const files = { move: noted("move", {}), list: noted("list", { entries: listed }), remove: noted("remove", {}) };
  return { calls, chat, apis: { chats, files } };
}

describe("undoing a bot's room change", () => {
  it.each([
    ["a pin, mute or put away puts the place back", { op: "place", chatId: 4, changes: { pinned: false } }, ["changePlace", "4", { pinned: false }]],
    ["a rename names the chat back", { op: "rename", chatId: "4", title: "Kitchen" }, ["rename", "4", "Kitchen"]],
    ["a join-in setting turns it back", { op: "joinIn", chatId: "4", on: false }, ["setJoinIn", "4", false]],
    ["a bot taken out brings it back in", { op: "addBot", chatId: "4", botId: "7" }, ["addBot", "4", "7"]],
    ["a new leader gives the lead back", { op: "leader", chatId: "4", botId: "7" }, ["chooseLeader", "4", "7"]]
  ])("%s, answering the chat as the route does", async (_what, undo, call) => {
    const { calls, chat, apis } = routes();
    expect([await undoBotChange(undo, apis), calls]).toEqual([{ chat }, [call]]);
  });
});

describe("undoing a bot's file change", () => {
  it("moves a moved file back, answering no chat", async () => {
    const { calls, apis } = routes();
    const undone = await undoBotChange({ op: "moveFile", chatId: 4, botId: "7", from: "/files/chat/b.txt", to: "/files/chat/a.txt" }, apis);
    expect([undone, calls]).toEqual([null, [["move", "7", "/files/chat/b.txt", "/files/chat/a.txt", "4"]]]);
  });

  it("removes a folder the bot made while it is still empty", async () => {
    const { calls, apis } = routes();
    const undone = await undoBotChange({ op: "removeFolder", chatId: "4", botId: "7", path: "/files/chat/Plans" }, apis);
    expect([undone, calls]).toEqual([null, [["list", "7", "/files/chat/Plans", "4"], ["remove", "7", "/files/chat/Plans", "4"]]]);
  });

  it("leaves a folder something has been put in since, saying so, and removes nothing", async () => {
    const { calls, apis } = routes({ listed: [{ name: "menu.pdf" }] });
    const refused = await undoBotChange({ op: "removeFolder", chatId: "4", botId: "7", path: "/files/chat/Plans" }, apis).catch((error) => error);
    expect([refused.message, refused.folderInUse, calls]).toEqual([FOLDER_IN_USE, true, [["list", "7", "/files/chat/Plans", "4"]]]);
  });
});

describe("a change this page can't undo", () => {
  it("is refused in words for an op it doesn't know, calling nothing", async () => {
    const { calls, apis } = routes();
    const refused = await undoBotChange({ op: "paint", chatId: "4" }, apis).catch((error) => error);
    expect([refused.message, calls]).toEqual(["That can't be undone here.", []]);
  });

  it("is refused in words for a preference change without the page's lines", async () => {
    const { calls, apis } = routes();
    const refused = await undoBotChange({ op: "preferences", lineId: "9" }, apis).catch((error) => error);
    expect([refused.message, calls]).toEqual(["That can't be undone here.", []]);
  });
});
