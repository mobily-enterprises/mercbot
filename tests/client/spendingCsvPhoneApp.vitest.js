import { nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// Settings → Spending's Download CSV inside a phone app (D-76, D-251): a link there sends no credentials, so the CSV's
// address is a signed link (serverAddress.js), and Download CSV is offered once it has come, never a bare server path
// the app can't open. Signing is a stand-in that answers when the test says; the report route answers at once.
const signing = vi.hoisted(() => ({ asked: [], answer: null }));
vi.mock("@jskit-ai/http-web/client", async (importOriginal) => ({
  ...(await importOriginal()),
  signedUrls: (paths) => {
    signing.asked.push(...paths);
    return new Promise((resolve) => { signing.answer = () => resolve(new Map(paths.map((path) => [path, "https://server.example/api/session/link/7"]))); });
  }
}));
vi.mock("../../src/components/mercbot/MercbotSpendingChart.vue", () => ({ default: { render: () => null } }));

const REPORT = { scope: "own", totalNano: 0, byKind: [], byBot: [], byPerson: [], byDay: [], daysKept: true };

// Each test's own page: the links serverAddress.js keeps are the page's, so each test starts with none.
async function reportOnPage() {
  vi.resetModules();
  (await import("../../src/components/mercbot/homeApi.js")).setCurrentHome("rossi");
  const { accountApi } = await import("../../src/components/mercbot/accountApi.js");
  accountApi.spending = async () => REPORT;
  const { default: MercbotSpendingReport } = await import("../../src/components/mercbot/MercbotSpendingReport.vue");
  return bareMount(MercbotSpendingReport);
}

beforeEach(() => {
  signing.asked = [];
  vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-11T10:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a spending report's CSV inside a phone app", () => {
  it("is offered at the month's signed link once it has come, and not before", async () => {
    const report = await reportOnPage();
    // Read as the report's range row draws it (bareMount draws no Vuetify parts).
    expect(report.setup.csvUrl).toBe("");
    await promiseSteps();
    expect(signing.asked).toEqual(["/api/w/rossi/spending/export?from=2026-12-01&to=2026-12-31"]);
    signing.answer();
    await promiseSteps();
    await nextTick();
    expect(report.setup.csvUrl).toBe("https://server.example/api/session/link/7");
    report.unmount();
  });
});
