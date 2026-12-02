import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Settings → Recurring tasks (D-132) reads its list as it opens and again after each change: two reads can be out at
// once, and the server can answer them in either order. The route is a stand-in that answers each read only when the
// test says.
const reads = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: {
    recurringTasks: () => new Promise((resolve, reject) => reads.push({ resolve, reject }))
  }
}));
const { default: MercbotSettingsRecurringTasks } = await import("../../src/components/mercbot/MercbotSettingsRecurringTasks.vue");

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const listOf = (name) => ({ tasks: [], costScope: "home", others: null, notListedNano: 0, name });

describe("Settings → Recurring tasks' reads", () => {
  beforeEach(() => {
    reads.length = 0;
  });

  it("shows the newest read's list when an older read answers after it", async () => {
    const page = bareMount(MercbotSettingsRecurringTasks);
    const reread = page.setup.load();
    expect(reads.length).toBe(2);
    reads[1].resolve(listOf("newer"));
    await reread;
    reads[0].resolve(listOf("older"));
    await settle();
    expect(page.setup.list.name).toBe("newer");
    page.unmount();
  });

  it("keeps the newest read's list when an older read fails after it", async () => {
    const page = bareMount(MercbotSettingsRecurringTasks);
    const reread = page.setup.load();
    reads[1].resolve(listOf("newer"));
    await reread;
    reads[0].reject(Object.assign(new Error("Recurring tasks are resting for a minute."), { status: 503 }));
    await settle();
    expect([page.setup.list.name, page.setup.failed]).toEqual(["newer", ""]);
    page.unmount();
  });
});
