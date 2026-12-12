import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// Settings → General → Notifications (D-133) before its settings arrive: rows in the shape of what comes, so nothing
// jumps when they do.
vi.mock("../../src/components/mercbot/accountApi.js", () => ({ accountApi: { push: () => new Promise(() => {}) }, saidByServer: (_error, words) => words }));
const { default: MercbotSettingsNotifications } = await import("../../src/components/mercbot/MercbotSettingsNotifications.vue");
/** The skeleton's bones, in order, each named by its type (Vuetify's v-skeleton-loader__<type>). */
const bones = (html) => [...html.matchAll(/v-skeleton-loader__bone v-skeleton-loader__([\w-]+)/gu)].map(([, type]) => type);

describe("notification settings while they load", () => {
  it("shows four two-line placeholder rows under its title, said to be loading, not a line of text", async () => {
    const { html, text } = await rendered(MercbotSettingsNotifications);
    const row = ["list-item-two-line", "sentences", "text", "text"];
    expect([/<div aria-busy="true" aria-label="Loading notification settings">/u.test(html), bones(html), text]).toEqual([true, [...row, ...row, ...row, ...row], "Notifications"]);
  });
});
