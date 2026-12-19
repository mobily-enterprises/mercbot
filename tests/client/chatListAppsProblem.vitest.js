import { describe, expect, it } from "vitest";
import { buildSidebarModel } from "../../src/components/mercbot/chatDirectory.js";
import MercbotChatList from "../../src/components/mercbot/MercbotChatList.vue";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { PLACE_ALERT, wordsIn } from "./ssrRendered.js";

// The sidebar's Apps section when the home's apps couldn't be read: the section is there even with no apps to list,
// saying the server's words in place with Try again, which asks the shell to read them again ("retry-apps"); folded, the
// section says nothing of it.
const listWith = (props) => {
  const retries = [];
  const model = buildSidebarModel({ chats: [], sections: [], publicRooms: [], people: [], bots: [], me: "1" });
  return {
    retries,
    shown: renderedWithPresses(MercbotChatList, { model, sections: [], me: "1", apps: [], onRetryApps: () => retries.push("retry"), ...props })
  };
};

describe("the sidebar's Apps section when the apps couldn't be read", () => {
  it("shows the section with the server's words in place and one Try again, with no apps to list", async () => {
    const { html } = await listWith({ appsProblem: "Apps are resting." }).shown;
    expect(wordsIn(html, /aria-label="Apps"/u)).toEqual(["Apps Apps are resting. Try again"]);
    expect(wordsIn(html, /data-testid="sidebar-apps-problem"/u)).toEqual(["Apps are resting. Try again"]);
    expect(html.match(/<div[^>]*data-testid="sidebar-apps-problem"[^>]*>/u)?.[0]).toMatch(PLACE_ALERT);
  });

  it("asks the shell to read the apps again when Try again is pressed", async () => {
    const { retries, shown } = listWith({ appsProblem: "Apps are resting." });
    pressOf((await shown).drawn, "VBtn", "Try again")();
    expect(retries).toEqual(["retry"]);
  });

  it("says nothing of the problem while the section is folded", async () => {
    const { html } = await listWith({ appsProblem: "Apps are resting.", folded: { apps: true } }).shown;
    // No count: a folded section counts only what it hides, and there are no apps to hide.
    expect(wordsIn(html, /aria-label="Apps"/u)).toEqual(["Apps"]);
    expect(html.includes("sidebar-apps-problem")).toBe(false);
  });

  it("has no Apps section with no apps and no problem", async () => {
    const { html } = await listWith({}).shown;
    expect(wordsIn(html, /aria-label="Apps"/u)).toEqual([]);
  });
});
