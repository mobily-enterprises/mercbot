import { h } from "vue";
import { describe, expect, it } from "vitest";
import { buildSidebarModel } from "../../src/components/mercbot/chatDirectory.js";
import { rendered, textOf } from "./ssrRendered.js";

const { default: MercbotChatList } = await import("../../src/components/mercbot/MercbotChatList.vue");

// A sidebar section shown with nothing in it says so under its +, never a bare heading (the owner, 20 Dec 2026): People
// shown because a copy's + lets the person invite someone, and Apps for those who may get apps.

const ME = [{ id: "1", name: "Anna Rossi" }];
const BOTS = [{ id: "7", name: "Chef", color: "#E65100", shape: "cloud", isMain: true, archivedAt: null }];
const INVITE = { component: { render: () => h("button", { "aria-label": "Invite people" }) } };

/** The list's text for a home where Anna is alone with Chef. */
async function listText({ folded = {}, ...props } = {}) {
  const model = buildSidebarModel({ chats: [], sections: [], publicRooms: [], people: ME, bots: BOTS, membersFailed: false, me: "1", folded, more: {}, hiddenExpanded: false, archivedExpanded: false });
  const { html } = await rendered(MercbotChatList, { model, sections: [], me: "1", hiddenExpanded: false, archivedExpanded: false, folded, homeName: "Rossi family", ...props });
  return textOf(html);
}

describe("an empty sidebar section", () => {
  it("says People has nobody else yet when its + lets the person invite someone", async () => {
    expect(await listText({ peopleActions: [INVITE] })).toContain("People Nobody else here yet");
  });

  it("says Apps has no apps yet, beside its +, to someone who may get apps", async () => {
    expect(await listText({ apps: [], canGetApps: true })).toContain("Apps No apps yet");
  });

  it("says nothing while the section is folded", async () => {
    const text = await listText({ peopleActions: [INVITE], apps: [], canGetApps: true, folded: { people: true, apps: true } });
    expect([text.includes("Nobody else here yet"), text.includes("No apps yet")]).toEqual([false, false]);
  });
});
