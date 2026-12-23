import { ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";

// What can be put back is done at once, then said in the snackbar with Undo, which puts it back (the JSKIT UX page's
// "Undo for what can be undone"): a chat hidden from the sidebar, a person or a bot taken out of a room (Chat details'
// ×) and a section of the person's own list deleted. The chat routes are stand-ins that note each call and answer as
// the server would.
const log = vi.hoisted(() => []);
const answers = vi.hoisted(() => ({ sections: [], sectionChats: [] }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => {
  // A change to one chat: noted, and answered with the chat.
  const chatChange = (name) => async (chatId, what) => {
    log.push([name, chatId, what]);
    return { chat: { id: chatId } };
  };
  return { chatsApi: {
    changePlace: chatChange("changePlace"),
    removePerson: chatChange("removePerson"),
    addPerson: chatChange("addPerson"),
    removeBot: chatChange("removeBot"),
    addBot: chatChange("addBot"),
    removeSection: async (sectionId) => {
      log.push(["removeSection", sectionId]);
      answers.sections = answers.sections.filter((section) => section.id !== sectionId);
      return { sections: answers.sections, chatIds: answers.sectionChats };
    },
    createSection: async (name) => {
      log.push(["createSection", name]);
      answers.sections = [...answers.sections, { id: "9", name, collapsed: false }];
      return { sections: answers.sections };
    },
    moveSection: async (sectionId, direction) => {
      log.push(["moveSection", sectionId, direction]);
      const at = answers.sections.findIndex((section) => section.id === sectionId);
      const next = [...answers.sections];
      [next[at - 1], next[at]] = [next[at], next[at - 1]];
      answers.sections = next;
      return { sections: answers.sections };
    },
    updateSection: async (sectionId, changes) => {
      log.push(["updateSection", sectionId, changes]);
      return { section: { ...answers.sections.find((section) => section.id === sectionId), ...changes } };
    }
  } };
});
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: {} }));
const { useSidebarCommands } = await import("../../src/components/mercbot/useSidebarCommands.js");

const ROOM = {
  id: "5",
  kind: "public",
  title: "Kitchen reno",
  people: [{ userId: "1", name: "Anna Rossi" }, { userId: "2", name: "Ben Rossi" }],
  bots: [{ botId: "7", name: "Chef" }],
  sectionId: "4"
};

beforeEach(() => {
  log.length = 0;
});

/** The shell's commands over one room in the list, the snackbar's notes kept in `notes`. */
function commands(sectionsNow = [{ id: "3", name: "Work", collapsed: false }, { id: "4", name: "Home", collapsed: true }], sectionChats = ["5", "6"]) {
  answers.sections = sectionsNow;
  answers.sectionChats = sectionChats;
  let chats = [ROOM, { ...ROOM, id: "6", title: "Garden" }];
  const store = {
    chatOf: (chatId) => chats.find((chat) => chat.id === chatId) ?? null,
    chatsNow: () => chats,
    knowsChat: (chatId) => chats.some((chat) => chat.id === chatId),
    updateChat: (chat) => { chats = chats.map((entry) => (entry.id === chat.id ? { ...entry, ...chat } : entry)); }
  };
  const notes = [];
  const failures = [];
  const sections = ref(sectionsNow);
  const { runCommand } = useSidebarCommands({
    sections, editingSectionId: ref(""), store, team: {}, dropChat: () => {}, open: {}, copy: () => {},
    reportFailure: (words) => failures.push(words), homeSlug: () => "rossi", more: ref({}), archived: {},
    notify: (message, action) => notes.push({ message, action })
  });
  return { runCommand, notes, failures, sections, chatsNow: () => chats };
}

describe("Undo in the snackbar", () => {
  it("hides a chat from the sidebar at once, says where it went, and Undo shows it again", async () => {
    const shell = commands();
    await shell.runCommand({ name: "hide", args: { chatId: "5" } });
    expect(shell.notes.map((note) => [note.message, note.action?.label])).toEqual([["Kitchen reno is hidden from the sidebar: it's under Hidden chats.", "Undo"]]);
    await shell.notes[0].action.handler();
    expect(log).toEqual([["changePlace", "5", { hidden: true }], ["changePlace", "5", { hidden: false }]]);
  });

  it("takes a person out of a room at once, names them, and Undo brings them back in", async () => {
    const shell = commands();
    await shell.runCommand({ name: "removePerson", args: { chatId: "5", userId: "2" } });
    expect(shell.notes.map((note) => [note.message, note.action?.label])).toEqual([["Took Ben Rossi out of Kitchen reno.", "Undo"]]);
    await shell.notes[0].action.handler();
    expect(log).toEqual([["removePerson", "5", "2"], ["addPerson", "5", "2"]]);
  });

  it("takes a bot out of a room at once, names it, and Undo brings it back in", async () => {
    const shell = commands();
    await shell.runCommand({ name: "removeBot", args: { chatId: "5", botId: "7" } });
    expect(shell.notes.map((note) => [note.message, note.action?.label])).toEqual([["Took Chef out of Kitchen reno.", "Undo"]]);
    await shell.notes[0].action.handler();
    expect(log).toEqual([["removeBot", "5", "7"], ["addBot", "5", "7"]]);
  });

  it("deletes a section at once, names it, and Undo makes it again in its place, folded as it was, with its chats", async () => {
    const shell = commands();
    await shell.runCommand({ name: "deleteSection", args: { sectionId: "4" } });
    expect(shell.notes.map((note) => [note.message, note.action?.label])).toEqual([["Deleted the section “Home”. Its chats stay in your list.", "Undo"]]);
    log.length = 0;
    await shell.notes[0].action.handler();
    expect(log).toEqual([
      ["createSection", "Home"],
      ["updateSection", "9", { collapsed: true }],
      ["changePlace", "5", { sectionId: "9" }],
      ["changePlace", "6", { sectionId: "9" }]
    ]);
    expect(shell.sections.value.map((section) => [section.id, section.name, section.collapsed])).toEqual([["3", "Work", false], ["9", "Home", true]]);
  });

  // An archived chat keeps its section, and the page reads archived chats only when they're opened: the delete's answer
  // names every chat the section held.
  it("Undo puts back every chat the server says the section held, those the page never read too", async () => {
    const shell = commands(undefined, ["5", "6", "8"]);
    await shell.runCommand({ name: "deleteSection", args: { sectionId: "4" } });
    expect(shell.chatsNow().map((chat) => [chat.id, chat.sectionId])).toEqual([["5", null], ["6", null]]);
    log.length = 0;
    await shell.notes[0].action.handler();
    expect(log.filter(([what]) => what === "changePlace")).toEqual([
      ["changePlace", "5", { sectionId: "9" }],
      ["changePlace", "6", { sectionId: "9" }],
      ["changePlace", "8", { sectionId: "9" }]
    ]);
  });

  it("puts a deleted section back where it was among the others", async () => {
    const shell = commands([{ id: "4", name: "Home", collapsed: false }, { id: "3", name: "Work", collapsed: false }]);
    await shell.runCommand({ name: "deleteSection", args: { sectionId: "4" } });
    log.length = 0;
    await shell.notes[0].action.handler();
    expect(log.filter(([what]) => what === "createSection" || what === "moveSection")).toEqual([["createSection", "Home"], ["moveSection", "9", "up"]]);
    expect(shell.sections.value.map((section) => section.name)).toEqual(["Home", "Work"]);
  });

  it("says why when Undo itself is refused", async () => {
    const shell = commands();
    await shell.runCommand({ name: "removePerson", args: { chatId: "5", userId: "2" } });
    const { chatsApi } = await import("../../src/components/mercbot/chatsApi.js");
    const refusal = Object.assign(new Error("This room is archived. Unarchive it to add people."), { status: 409 });
    const add = vi.spyOn(chatsApi, "addPerson").mockRejectedValueOnce(refusal);
    await shell.notes[0].action.handler();
    expect(shell.failures).toEqual(["This room is archived. Unarchive it to add people."]);
    add.mockRestore();
  });
});
