import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Settings → Mercbot account (D-31) left while its link is still being read, or while a Link the person pressed is on
// its way: a link that turns out to be waiting for the hub's approval isn't watched any more, so the page asks the hub
// nothing after the person has gone. The link routes are stand-ins; the clock is the test's.
const NOT_LINKED = { linked: false, pending: false, hubUrl: "https://hub.example", canLink: true };
const hub = vi.hoisted(() => ({ answer: null, linked: null, status: null, checks: 0 }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  bridgeApi: {
    status: () => hub.status(),
    link: () => new Promise((resolve) => {
      hub.linked = resolve;
    }),
    check: async () => {
      hub.checks += 1;
      return { linked: false, pending: true, hubUrl: "https://hub.example", canLink: true };
    }
  }
}));
const { default: MercbotSettingsLink } = await import("../../src/components/mercbot/MercbotSettingsLink.vue");

afterEach(() => {
  vi.useRealTimers();
  hub.checks = 0;
});

describe("Settings → Mercbot account, left while it reads", () => {
  it("asks the hub nothing once the person has left", async () => {
    vi.useFakeTimers();
    hub.status = () => new Promise((resolve) => {
      hub.answer = resolve;
    });
    const page = bareMount(MercbotSettingsLink, { onFailure: () => {} });
    page.unmount();
    hub.answer({ linked: false, pending: true, hubUrl: "https://hub.example", canLink: true });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(hub.checks).toBe(0);
  });

  it("asks the hub nothing when a Link answers after the person has left", async () => {
    vi.useFakeTimers();
    hub.status = async () => NOT_LINKED;
    vi.stubGlobal("window", { open: () => ({ close() {}, location: {} }) });
    const page = bareMount(MercbotSettingsLink, { onFailure: () => {} });
    await vi.advanceTimersByTimeAsync(0);
    const pressed = page.setup.link();
    page.unmount();
    hub.linked({ code: "ABCD", approveUrl: "https://hub.example/approve" });
    await pressed;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(hub.checks).toBe(0);
  });
});
