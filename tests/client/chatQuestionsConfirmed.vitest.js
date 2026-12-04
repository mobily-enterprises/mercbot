import { describe, expect, it, vi } from "vitest";
import { buildSidebarModel } from "../../src/components/mercbot/chatDirectory.js";
import { bareMount } from "./bareMount.js";

// Archive, Leave and Delete ask first (chatMenus.js chatQuestion); the person's yes, in the sidebar's list or in Chat
// details, is the shell's command for that chat (archiveChat, leaveChat, deleteChat), and the question closes. The
// details panel's routines read and its files and computer screens are stand-ins.
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { routinesIn: async () => ({ routines: [] }) } }));
vi.mock("../../src/components/files/FileBrowser.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotChatComputers.vue", () => ({ default: { render: () => null } }));
const { default: MercbotChatList } = await import("../../src/components/mercbot/MercbotChatList.vue");
const { default: MercbotChatDetails } = await import("../../src/components/mercbot/MercbotChatDetails.vue");

const chat = { id: "9", kind: "public", title: "Kitchen reno", everyone: false, directBotId: null, directPerson: null, archivedAt: null, madeBy: "2", people: [{ userId: "2", name: "Anna" }], bots: [] };
const ACTIONS = [["archive", "archiveChat"], ["leave", "leaveChat"], ["remove", "deleteChat"]];

describe("a chat question answered yes", () => {
  it.each(ACTIONS)("in the sidebar's list, %s sends %s for the chat asked about and closes the question", (action, name) => {
    const sent = [];
    const model = buildSidebarModel({ chats: [chat], sections: [], publicRooms: [], people: [], bots: [], me: "2" });
    const list = bareMount(MercbotChatList, { model, sections: [], me: "2", onCommand: (sending) => sent.push(sending) });
    list.setup.asking = { action, chat };
    list.setup.confirmAsked();
    expect(sent).toEqual([{ name, args: { chatId: "9" } }]);
    expect(list.setup.asking).toBe(null);
    list.unmount();
  });

  it.each(ACTIONS)("in Chat details, %s sends %s for its chat and closes the question", (action, name) => {
    const sent = [];
    const details = bareMount(MercbotChatDetails, { chat, me: "2", homeName: "Rossi family", onCommand: (sending) => sent.push(sending) });
    details.setup.asking = action;
    details.setup.confirmAsked();
    expect(sent).toEqual([{ name, args: { chatId: "9" } }]);
    expect(details.setup.asking).toBe("");
    details.unmount();
  });
});
