import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";
import { bareMount } from "./bareMount.js";

// Chat details reads the chat's routines for its Chat tab, which shows them, the first time that tab shows for the
// chat: opened on Files or Computer it reads none, and going back and forth between tabs reads them once (Speed pass,
// M2-5). The routines route is a stand-in that counts its reads; the files and computer screens are stand-ins.
const reads = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { routinesIn: async (chatId) => (reads.push(chatId), { routines: [] }) } }));
vi.mock("../../src/components/files/FileBrowser.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotChatComputers.vue", () => ({ default: { render: () => null } }));
const { default: MercbotChatDetails } = await import("../../src/components/mercbot/MercbotChatDetails.vue");

const chat = { id: "9", kind: "private", title: "Kitchen reno", everyone: false, directBotId: null, directPerson: null, archivedAt: null, madeBy: "2", people: [{ userId: "2", name: "Anna" }], bots: [] };

afterEach(() => {
  reads.length = 0;
  shellPreferences.detailsTab = "details";
});

describe("chat details' routines", () => {
  it("are read only once the Chat tab shows, and once for the chat however often it shows again", async () => {
    shellPreferences.detailsTab = "files";
    const details = bareMount(MercbotChatDetails, { chat, me: "2", homeName: "Rossi family" });
    await nextTick();
    expect(reads).toEqual([]);
    details.setup.tab = "details";
    await nextTick();
    details.setup.tab = "computer";
    await nextTick();
    details.setup.tab = "details";
    await nextTick();
    expect(reads).toEqual(["9"]);
    details.unmount();
  });
});
