import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { rendered } from "./ssrRendered.js";
import { nextTurn } from "./settle.js";

// Settings → Permissions' Auto-review switch: it sends the person's choice, shows what the server answers, and reads as
// unavailable while that saves. The policy routes are stand-ins; the switch's save answers when the test lets it.
const server = vi.hoisted(() => ({ calls: [], release: null }));
const RULES = [{ id: "1", behaviour: "ask", action: "send an email to someone new" }];
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: {
    policy: async () => ({ autoReview: true, rules: RULES }),
    setAutoReview: (value) => {
      server.calls.push(["setAutoReview", value]);
      return new Promise((resolve) => { server.release = () => resolve({ autoReview: value, rules: RULES }); });
    }
  }
}));
const { default: MercbotSettingsPermissions } = await import("../../src/components/mercbot/MercbotSettingsPermissions.vue");

/** The Auto-review switch's opening tag, as rendered. */
const autoReviewSwitch = (html) => html.match(/<button[^>]*role="switch"[^>]*aria-label="Auto-review"[^>]*>/u)?.[0] ?? null;

describe("Settings → Permissions' Auto-review switch", () => {
  it("turned off sends that choice and shows the server's answer", async () => {
    server.calls.length = 0;
    const page = bareMount(MercbotSettingsPermissions);
    await nextTurn();
    page.setup.setAutoReview(false);
    server.release?.();
    await nextTurn();
    expect(server.calls).toEqual([["setAutoReview", false]]);
    expect(page.setup.policy).toEqual({ autoReview: false, rules: RULES });
    page.unmount();
  });

  it("reads as unavailable while its change saves", async () => {
    const { html } = await rendered(MercbotSettingsPermissions, {}, async (setup) => {
      await setup.load();
      setup.setAutoReview(false);
    });
    expect(autoReviewSwitch(html)).toContain("aria-disabled=\"true\"");
    expect(autoReviewSwitch(html)).toContain("aria-checked=\"true\"");
  });
});
