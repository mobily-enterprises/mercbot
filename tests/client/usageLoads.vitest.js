import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// Settings → Usage's This month and Internet today, when their read fails: each says so in its place, with Try again,
// never a placeholder left waiting for an answer that won't come. The routes are stand-ins that fail; the spending report
// and the month's table are stand-ins of their own.
vi.mock("../../src/components/mercbot/filesApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  internetApi: { today: async () => { throw Object.assign(new Error("Request failed with status 503."), { status: 503 }); } }
}));
vi.mock("../../src/components/mercbot/accountApi.js", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, accountApi: { ...real.accountApi, usage: async () => { throw Object.assign(new Error("Request failed with status 503."), { status: 503 }); } } };
});
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotSpendingReport.vue", () => none);
vi.mock("../../src/components/account/settings/AccountSettingsUsageSection.vue", () => none);
const { default: MercbotInternetToday } = await import("../../src/components/mercbot/MercbotInternetToday.vue");
const { default: MercbotSettingsUsage } = await import("../../src/components/mercbot/MercbotSettingsUsage.vue");

/** The part's HTML once its read has failed. */
const failed = async (component) => (await rendered(component, { onFailure: () => {} }, (setup) => setup.load())).html;
/** Each tonal compact alert's words, through its Try again. */
const alerts = (html) => [...html.matchAll(/<div class="v-alert[^"]*v-alert--density-compact[^"]*v-alert--variant-tonal[^"]*"[^>]*role="alert"[^>]*>([\s\S]*?Try again)/gu)]
  .map(([, inside]) => inside.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim());

describe("Settings → Usage when a read fails", () => {
  it("says Internet today couldn't be read, with Try again, in its place", async () => {
    const html = await failed(MercbotInternetToday);
    expect(html).not.toContain("mb-internet__loading");
    expect(alerts(html)).toEqual(["Today's internet use couldn't be read. Try again"]);
  });

  it("says this month's use couldn't be read, with Try again, in its place", async () => {
    const html = await failed(MercbotSettingsUsage);
    expect(html).not.toContain("mb-spend__loading");
    expect(alerts(html)[0]).toBe("This month's use couldn't be read. Try again");
  });
});

describe("Settings → Usage's How spending is counted", () => {
  it("says spending is what each provider reports, and a use whose cost it didn't report is unknown, never $0 (D-272)", async () => {
    const html = await failed(MercbotSettingsUsage);
    const hint = /<p class="mb-set-row mb-spend__hint"[^>]*>([\s\S]*?)<\/p>/u.exec(html)?.[1].replace(/\s+/gu, " ").trim();
    expect(hint).toBe(
      "Spending is what your own keys' work costs at the AI providers, as each provider reports it; a use whose cost its " +
        "provider didn't report is shown as unknown, never as $0. The time chats' computers are awake and bots' commands " +
        "run is counted as use, with no cost. Days and months are UTC's."
    );
  });
});
