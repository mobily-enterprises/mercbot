import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { toChatRow } from "../../src/components/mercbot/chatDirectory.js";
import { useChatMessages } from "../../src/components/mercbot/useChatMessages.js";
import { useSidebarCommands } from "../../src/components/mercbot/useSidebarCommands.js";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";

// A room put away says where it went in the words of the mode in use: Classic's sidebar keeps it under Hidden chats;
// amazing mode has no sidebar, and keeps it under Put away in Go to a room (plan item 44; item 8, nothing of Classic).
// The route is a stand-in answering the room as the server does, put away.
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()),
  createHttpClient: () => ({
    request: async () => ({ chat: { id: "1", kind: "public", title: "Kitchen", place: { hidden: true }, people: [], bots: [] } })
  })
}));

const mode = shellPreferences.mode;
beforeEach(() => setCurrentHome("rossi"));
afterEach(() => { shellPreferences.mode = mode; });

/** What the snackbar says as Kitchen is put away in `inMode`. */
async function saidPuttingAway(inMode) {
  shellPreferences.mode = inMode;
  const chats = ref([toChatRow({ id: "1", kind: "public", title: "Kitchen", place: {}, people: [], bots: [] })]);
  const store = useChatMessages({ chats, currentChatId: () => "" });
  const said = [];
  const { runCommand } = useSidebarCommands({ sections: ref([]), editingSectionId: ref(""), store, team: {}, dropChat: () => {}, open: {},
    copy: () => {}, reportFailure: (message, error) => { throw error || new Error(message); }, homeName: () => "", homeSlug: () => "rossi",
    more: ref({}), notify: (text, action) => said.push([text, action.label]) });
  await runCommand({ name: "hide", args: { chatId: "1" } });
  return said;
}

describe("a room put away", () => {
  it("is under Hidden chats in Classic's sidebar", async () => {
    expect(await saidPuttingAway("classic")).toEqual([["Kitchen is hidden from the sidebar: it's under Hidden chats.", "Undo"]]);
  });

  it("is under Put away in Go to a room in amazing mode, which has no sidebar", async () => {
    expect(await saidPuttingAway("amazing")).toEqual([["Kitchen is put away: it's under Put away in Go to a room.", "Undo"]]);
  });
});
