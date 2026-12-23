import { ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";

// A sidebar section folded by its header (useSidebarCommands' toggleSection): it folds at once and the fold is saved on
// the server. And the section and pin commands take only what the server answers they changed, so the chats the list
// has (hidden ones, those past its first page) stay. The route is a stand-in that records each call, answers as the
// test says (`answer`) and refuses when the test says.
const route = vi.hoisted(() => ({ calls: [], refuse: null, answer: null }));
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()),
  createHttpClient: () => ({
    async request(url, options = {}) {
      route.calls.push({ url, method: options.method || "GET", body: options.body });
      if (route.refuse) throw route.refuse;
      if (route.answer) return route.answer;
      return { section: { id: "3", name: "Work", collapsed: options.body?.collapsed } };
    }
  })
}));
const { useSidebarCommands } = await import("../../src/components/mercbot/useSidebarCommands.js");
const { useChatMessages } = await import("../../src/components/mercbot/useChatMessages.js");
const { toChatRow } = await import("../../src/components/mercbot/chatDirectory.js");

beforeEach(() => {
  route.calls.length = 0;
  route.refuse = null;
  route.answer = null;
  setCurrentHome("rossi");
});

function commandsWith(sections) {
  const reportFailure = vi.fn();
  const { runCommand } = useSidebarCommands({ sections, reportFailure });
  return { runCommand, reportFailure };
}

describe("folding a sidebar section", () => {
  it("folds it at once and saves the fold", async () => {
    const sections = ref([{ id: "3", name: "Work", collapsed: false }, { id: "4", name: "Home", collapsed: false }]);
    const { runCommand, reportFailure } = commandsWith(sections);
    await runCommand({ name: "toggleSection", args: { section: sections.value[0] } });
    expect(sections.value.map((section) => section.collapsed)).toEqual([true, false]);
    expect(route.calls).toEqual([{ url: "/api/w/rossi/chat-sections/3", method: "PATCH", body: { collapsed: true } }]);
    expect(reportFailure).not.toHaveBeenCalled();
  });

  it("unfolds it again, saying so, when the server refuses the fold", async () => {
    route.refuse = Object.assign(new Error("Server error"), { status: 500 });
    const sections = ref([{ id: "3", name: "Work", collapsed: false }, { id: "4", name: "Home", collapsed: false }]);
    const { runCommand, reportFailure } = commandsWith(sections);
    await runCommand({ name: "toggleSection", args: { section: sections.value[0] } });
    expect(sections.value.map((section) => section.collapsed)).toEqual([false, false]);
    expect(reportFailure.mock.calls).toEqual([["That didn't work. Try again.", route.refuse]]);
  });
});

/** A chat as the server answers it, with the person's place in it. */
const view = (id, place = {}) => ({ id, kind: "public", title: `Chat ${id}`, people: [], bots: [], place: { pinPosition: null, sectionId: null, hidden: false, ...place } });

describe("the section and pin commands", () => {
  /**
   * A list of 130 chats, as the page has it after reading past its first page and showing its hidden ones: 11 and 12
   * pinned, 13 and 14 in the section Work (3), 15 hidden.
   */
  function sidebar() {
    const places = { 11: { pinPosition: 0 }, 12: { pinPosition: 1 }, 13: { sectionId: "3" }, 14: { sectionId: "3" }, 15: { hidden: true } };
    const chats = ref(Array.from({ length: 130 }, (_, at) => toChatRow(view(String(at + 11), places[at + 11]))));
    const store = useChatMessages({ chats, currentChatId: () => "" });
    const sections = ref([{ id: "3", name: "Work", collapsed: false }, { id: "4", name: "Home", collapsed: false }]);
    const editingSectionId = ref("");
    const reportFailure = vi.fn();
    const { runCommand } = useSidebarCommands({ sections, editingSectionId, store, reportFailure, notify: () => {} });
    const placeOf = (id) => {
      const chat = chats.value.find((entry) => entry.id === id);
      return [chat.pinned, chat.pinPosition, chat.sectionId, chat.hidden];
    };
    return { chats, sections, editingSectionId, reportFailure, runCommand, placeOf };
  }

  it("keep every chat listed, hidden ones and those past the first page, after a section is made from a chat", async () => {
    const { chats, sections, editingSectionId, reportFailure, runCommand, placeOf } = sidebar();
    route.answer = { sections: [{ id: "3", name: "Work", collapsed: false }, { id: "5", name: "New section", collapsed: false }, { id: "4", name: "Home", collapsed: false }], chat: view("11", { sectionId: "5" }) };
    await runCommand({ name: "createSection", args: { chatId: "11" } });
    expect(reportFailure).not.toHaveBeenCalled();
    expect(chats.value.map((chat) => chat.id)).toEqual(Array.from({ length: 130 }, (_, at) => String(at + 11)));
    expect([sections.value.map((section) => section.id), editingSectionId.value]).toEqual([["3", "5", "4"], "5"]);
    expect([placeOf("11"), placeOf("15"), placeOf("140")]).toEqual([[false, null, "5", false], [false, null, null, true], [false, null, null, false]]);
  });

  it("keep every chat listed after a section is moved", async () => {
    const { chats, sections, reportFailure, runCommand } = sidebar();
    route.answer = { sections: [{ id: "4", name: "Home", collapsed: false }, { id: "3", name: "Work", collapsed: false }] };
    await runCommand({ name: "moveSection", args: { sectionId: "4", direction: "up" } });
    expect(reportFailure).not.toHaveBeenCalled();
    expect([chats.value.length, sections.value.map((section) => section.id)]).toEqual([130, ["4", "3"]]);
  });

  // The answer names every chat the section held, 900 an archived one the page hasn't read: it isn't added to the list.
  it("put a deleted section's chats back in the list's main part, keeping every chat listed", async () => {
    const { chats, sections, reportFailure, runCommand, placeOf } = sidebar();
    route.answer = { sections: [{ id: "4", name: "Home", collapsed: false }], chatIds: ["13", "14", "900"] };
    await runCommand({ name: "deleteSection", args: { sectionId: "3" } });
    expect(reportFailure).not.toHaveBeenCalled();
    expect([chats.value.length, sections.value.map((section) => section.id)]).toEqual([130, ["4"]]);
    expect([placeOf("13"), placeOf("14"), placeOf("15")]).toEqual([[false, null, null, false], [false, null, null, false], [false, null, null, true]]);
  });

  it("put the pins in their new order, keeping every chat listed", async () => {
    const { chats, reportFailure, runCommand, placeOf } = sidebar();
    route.answer = { pins: ["12", "11"] };
    await runCommand({ name: "reorderPins", args: { chatIds: ["12", "11"] } });
    expect(reportFailure).not.toHaveBeenCalled();
    expect(route.calls).toEqual([{ url: "/api/w/rossi/chat-pins", method: "PUT", body: { chatIds: ["12", "11"] } }]);
    expect([chats.value.length, placeOf("11"), placeOf("12"), placeOf("13")]).toEqual([130, [true, 1, null, false], [true, 0, null, false], [false, null, "3", false]]);
  });
});
