import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Settings → Mercbot account (D-31), while the person approves the link on the hub: each check is a call to the hub,
// whose route (POST /api/bridge/link/check) takes at most ten a minute from one address and refuses the eleventh 429
// (tests/server/outsideCallLimits.integration.test.js). The copy checks at a pace under that, and a check refused for
// the pace (another tab checking too) waits for the next one rather than giving up. The link routes are stand-ins whose
// link is waiting on the hub; the clock is the test's.
const hub = vi.hoisted(() => ({ checks: 0, refuse: 0, approved: false }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  bridgeApi: {
    status: async () => ({ linked: false, pending: true, hubUrl: "https://hub.example", canLink: true }),
    check: async () => {
      hub.checks += 1;
      if (hub.refuse > 0) {
        hub.refuse -= 1;
        throw Object.assign(new Error("Too many requests. Try again in a minute."), { status: 429, code: "kernel.http.rateLimited" });
      }
      return hub.approved
        ? { linked: true, name: "My Mercbot", hubUrl: "https://hub.example" }
        : { linked: false, pending: true, hubUrl: "https://hub.example", canLink: true };
    }
  }
}));
const { default: MercbotSettingsLink } = await import("../../src/components/mercbot/MercbotSettingsLink.vue");

beforeEach(() => {
  Object.assign(hub, { checks: 0, refuse: 0, approved: false });
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe("waiting for the hub to approve a link", () => {
  it("checks the hub 8 times in its first minute, under the ten a minute the server takes", async () => {
    const page = bareMount(MercbotSettingsLink, { onFailure: () => {} });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(hub.checks).toBe(8);
    expect(page.setup.problem).toBe("");
    page.unmount();
  });

  it("waits for the next check after one refused for its pace, and says it's linked once the hub approves", async () => {
    const notices = [];
    hub.refuse = 1;
    const page = bareMount(MercbotSettingsLink, { onFailure: () => {}, onNotify: (said) => notices.push(said) });
    await vi.advanceTimersByTimeAsync(7_000);
    expect(hub.checks).toBe(1);
    hub.approved = true;
    await vi.advanceTimersByTimeAsync(7_000);
    expect(hub.checks).toBe(2);
    expect(page.setup.problem).toBe("");
    expect(notices).toEqual(["This copy is now linked"]);
    expect(vi.getTimerCount()).toBe(0);
    page.unmount();
  });
});
