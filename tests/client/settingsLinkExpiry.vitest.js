import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Settings → Mercbot account, while the person approves the link on the hub: the copy checks every 3 seconds for up to
// 15 minutes. The link route is a stand-in whose link is never approved.
const hub = vi.hoisted(() => ({ checks: 0 }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  bridgeApi: {
    status: async () => ({ linked: false, pending: true, hubUrl: "https://hub.example" }),
    check: async () => {
      hub.checks += 1;
      return { linked: false, pending: true, hubUrl: "https://hub.example" };
    }
  }
}));
const { default: MercbotSettingsLink } = await import("../../src/components/mercbot/MercbotSettingsLink.vue");

afterEach(() => vi.useRealTimers());

describe("a link the hub never approves", () => {
  it("stops checking after 15 minutes and says it wasn't approved in time, with Start again still offered", async () => {
    vi.useFakeTimers();
    const page = bareMount(MercbotSettingsLink);
    await vi.advanceTimersByTimeAsync(15 * 60000 - 1);
    expect(page.setup.problem).toBe("");
    await vi.advanceTimersByTimeAsync(3001);
    expect(page.setup.problem).toBe("The link wasn't approved in time. Start again.");
    expect(page.setup.status.pending).toBe(true);
    const checked = hub.checks;
    await vi.advanceTimersByTimeAsync(60000);
    expect(hub.checks).toBe(checked);
    expect(vi.getTimerCount()).toBe(0);
    page.unmount();
  });
});
