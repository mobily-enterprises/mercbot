import { describe, expect, it, vi } from "vitest";
import { rendered, wordsIn } from "./ssrRendered.js";

// What connecting an app means, before signing in from a bot's card (MercbotConnectExplainer.vue): what asks first is
// what approvals do (approvals.js decide), so changes that can be undone, such as sorting mail or editing a Drive file,
// go ahead, and only what reaches other people or can't be undone waits for a yes. The dialog renders in place, as it
// does once it's open in a browser; v-pending is a browser's.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
vi.mock("../../src/components/mercbot/signInReturn.js", () => ({ signInInThisTab: () => false }));
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
const { default: MercbotConnectExplainer } = await import("../../src/components/mercbot/MercbotConnectExplainer.vue");

describe("Connect an app, from a bot's card", () => {
  it("says what goes ahead and what waits for a yes, as approvals decide", async () => {
    const plugin = { id: "gmail", name: "Gmail", oauth: true, accounts: [], logo: "" };
    const { html } = await rendered(MercbotConnectExplainer, { modelValue: true, plugin, botName: "Chef" });
    expect(wordsIn(html, /^<ul class="mb-explainer__points"/u)[0]).toBe([
      "Changes you can undo go ahead; anything that reaches other people or can't be undone waits for a yes on its card, unless you asked for exactly that.",
      "Gmail handles the login on its own page, so Chef only gets a key, not your password.",
      "Changed your mind? Remove the account in Connect accounts, with the bin on its line."
    ].join(" "));
  });
});
