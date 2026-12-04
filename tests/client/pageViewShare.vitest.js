import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// A page open in place of the chat: a failure in its Share dialog (its text that didn't copy) reaches the person, through
// the page's own failure, as the shell reports every failure. Share is a stand-in that fails as it's made; the page's
// other parts render nothing.
const COPY_FAILED = Object.assign(new Error("Couldn't copy to the clipboard."), { said: "Couldn't copy to the clipboard." });
vi.mock("../../src/components/mercbot/MercbotPageShare.vue", async () => {
  const { defineComponent } = await import("vue");
  return { default: defineComponent({ emits: ["failure"], setup: (_props, { emit }) => { emit("failure", COPY_FAILED); return () => null; } }) };
});
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotPageFrame.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPageVersions.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotMarkdownPage.vue", () => none);
const { default: MercbotPageView } = await import("../../src/components/mercbot/MercbotPageView.vue");

describe("a page's Share dialog failing", () => {
  it("passes the failure on to the person", async () => {
    const failures = [];
    await rendered(MercbotPageView, { botId: "7", path: "/files/chat/plan.html", title: "Plan", onFailure: (error) => failures.push(error) });
    expect(failures).toEqual([COPY_FAILED]);
  });
});
