import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Settings → Mercbot account (D-31) left while its link is still being read: a link that turns out to be waiting for
// the hub's approval isn't watched any more, so the page asks the hub nothing after the person has gone. The link
// routes are stand-ins; the clock is the test's.
const hub = vi.hoisted(() => ({ answer: null, checks: 0 }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  bridgeApi: {
    status: () => new Promise((resolve) => {
      hub.answer = resolve;
    }),
    check: async () => {
      hub.checks += 1;
      return { linked: false, pending: true, hubUrl: "https://hub.example", canLink: true };
    }
  }
}));
const { default: MercbotSettingsLink } = await import("../../src/components/mercbot/MercbotSettingsLink.vue");

afterEach(() => vi.useRealTimers());

describe("Settings → Mercbot account, left while it reads", () => {
  it("asks the hub nothing once the person has left", async () => {
    vi.useFakeTimers();
    const page = bareMount(MercbotSettingsLink, { onFailure: () => {} });
    page.unmount();
    hub.answer({ linked: false, pending: true, hubUrl: "https://hub.example", canLink: true });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(hub.checks).toBe(0);
  });
});
