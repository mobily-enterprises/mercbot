import { describe, expect, it } from "vitest";
import { addedItems } from "../../src/components/mercbot/addedActions.js";
import { messageMenuItems } from "../../src/components/mercbot/messageMenus.js";

// The items a copy built on Mercbot adds to Mercbot's menus (extensions.js messageActions and pageActions, D-226): on the
// menus whose subject they say they show for, after Mercbot's own, each running with that subject and its context.
const MESSAGE = { id: "41", role: "user", author: { id: "5" }, body: { text: "Hi" } };
const CHAT = { id: "9" };
const fromSomeoneElse = (message, { me }) => message.author.id !== me;

describe("the items a copy adds to a menu", () => {
  it("lists only the ones that show for the subject, and runs each with the subject and its context", () => {
    const runs = [];
    const actions = [
      { title: "Report", icon: "$flag", shows: fromSomeoneElse, run: (message, context) => runs.push(["Report", message.id, context.chat.id]) },
      { title: "Never", shows: () => false, run: () => runs.push(["Never"]) },
      { title: "Always", run: (message) => runs.push(["Always", message.id]) }
    ];
    const items = addedItems(actions, MESSAGE, { chat: CHAT, me: "2" });
    expect(items.map((item) => [item.title, item.icon])).toEqual([["Report", "$flag"], ["Always", undefined]]);
    items.forEach((item) => item.run());
    expect(runs).toEqual([["Report", "41", "9"], ["Always", "41"]]);
    expect(addedItems(actions, MESSAGE, { chat: CHAT, me: "5" }).map((item) => item.title), "not on the person's own message").toEqual(["Always"]);
  });

  it("puts them after Reply, Copy and Copy request ID in a message's menu", () => {
    const added = addedItems([{ title: "Report", icon: "$flag", run: () => {} }], MESSAGE);
    const items = messageMenuItems(MESSAGE, { reply: () => {}, copy: () => {}, added });
    expect(items.map((item) => item.title)).toEqual(["Reply", "Copy", "Copy request ID", "Report"]);
    expect(messageMenuItems(MESSAGE, { reply: () => {}, copy: () => {} }).map((item) => item.title)).toEqual(["Reply", "Copy", "Copy request ID"]);
  });
});
