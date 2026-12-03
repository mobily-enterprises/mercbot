import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";

// The shell's commands (the sidebar's menus, a member's card, Chat details) refused: each refusal says the server's own
// sentence, whatever its status (a bad name, a limit, who may), and one that failed on the way says Mercbot's words.
// The chat routes are stand-ins: `refusal` is what changing a chat's place throws.
const route = vi.hoisted(() => ({ refusal: null }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: {
  changePlace: async () => { throw route.refusal; },
  archive: async () => { throw route.refusal; },
  remove: async () => { throw route.refusal; }
} }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: {} }));
const { useSidebarCommands } = await import("../../src/components/mercbot/useSidebarCommands.js");

async function pinRefused(refusal, name = "pin") {
  route.refusal = refusal;
  const failures = [];
  const { runCommand } = useSidebarCommands({
    sections: ref([]), editingSectionId: ref(""), store: {}, team: {}, dropChat: () => {}, open: {}, copy: () => {},
    reportFailure: (words) => failures.push(words), homeName: () => "Rossi family", homeSlug: () => "rossi", more: ref({}), archived: {}
  });
  await runCommand({ name, args: { chatId: "9" } });
  return failures;
}

describe("a sidebar command refused", () => {
  it("says the server's sentence for a limit", async () => {
    expect(await pinRefused(Object.assign(new Error("You can pin up to 10 chats. Unpin one to pin this."), { status: 422, code: "bots_pin_limit" })))
      .toEqual(["You can pin up to 10 chats. Unpin one to pin this."]);
  });

  it("says it didn't work when it failed on the way", async () => {
    expect(await pinRefused(Object.assign(new Error("Failed to fetch"), { status: 0 }))).toEqual(["That didn't work. Try again."]);
  });

  it("says the server's own sentence for each thing refused in the everyone chat", async () => {
    const everyone = (message) => Object.assign(new Error(message), { status: 409, code: "bots_chat_everyone" });
    expect(await pinRefused(everyone("The everyone chat can't be archived: everyone in the home is in it."), "archiveChat"))
      .toEqual(["The everyone chat can't be archived: everyone in the home is in it."]);
    expect(await pinRefused(everyone("The everyone chat can't be deleted: everyone in the home is in it."), "deleteChat"))
      .toEqual(["The everyone chat can't be deleted: everyone in the home is in it."]);
  });
});
