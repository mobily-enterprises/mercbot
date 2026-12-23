import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLACE_ALERT as ALERT, rendered } from "./ssrRendered.js";

// A settings section whose read failed says so where it would have been, in the server's words when it refused, with
// Try again: never a blank area that waits forever, nor the words of an empty list. Its read stands in (`api`).
const api = vi.hoisted(() => ({}));
vi.mock("../../src/components/mercbot/accountApi.js", async (original) => {
  const real = await original();
  return { ...real, accountApi: { ...real.accountApi, spending: (...args) => api.spending(...args) } };
});
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { homeTemplates: (...args) => api.homeTemplates(...args) } }));

const { default: MercbotSpendingReport } = await import("../../src/components/mercbot/MercbotSpendingReport.vue");
const { default: MercbotSettingsTemplates } = await import("../../src/components/mercbot/MercbotSettingsTemplates.vue");

/** The section's words once its read has failed, and the failures it handed the shell. */
async function failedSection(component, { settled, start = () => {} }) {
  const failures = [];
  const { html, text } = await rendered(component, { onFailure: (error) => failures.push(error) }, async (setup) => {
    start(setup);
    await vi.waitFor(() => expect(settled(setup)).toBe(true));
  });
  return { html, text, failures };
}
const OFFLINE = Object.assign(new TypeError("Failed to fetch"), { status: 0 });
const refused = (message) => Object.assign(new Error(message), { status: 403 });

beforeEach(() => {
  for (const name of Object.keys(api)) delete api[name];
});

describe("Spending when its report didn't load", () => {
  const settled = (setup) => !setup.loading && Boolean(setup.loadProblem);
  // The report opens on this month: a day of the test's own, its timers left real.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-14T10:00:00.000Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("says so in place with Try again, never a blank box", async () => {
    api.spending = async () => { throw OFFLINE; };
    const { html, text, failures } = await failedSection(MercbotSpendingReport, { settled });
    expect(html).toMatch(ALERT);
    expect(text).toBe("Spending Month December 2026 Download CSV The spending report didn't load. Couldn't reach Mercbot. Check your connection and try again. Try again");
    expect([html.includes("mb-report__loading"), failures]).toEqual([false, []]);
  });

  it("says the server's refusal when it refused", async () => {
    api.spending = async () => { throw refused("Only the home's owners and admins see its spending."); };
    const { text } = await failedSection(MercbotSpendingReport, { settled });
    expect(text).toBe("Spending Month December 2026 Download CSV Only the home's owners and admins see its spending. Try again");
  });
});

describe("Your home's templates when they didn't load", () => {
  const settled = (setup) => Boolean(setup.loadProblem);

  it("says so in place with Try again, not that there are none yet", async () => {
    api.homeTemplates = async () => { throw OFFLINE; };
    // Its read starts as it's mounted, which a page rendered on the server doesn't do: the test starts it.
    const { html, text, failures } = await failedSection(MercbotSettingsTemplates, { settled, start: (setup) => setup.load() });
    expect(html).toMatch(ALERT);
    expect(text).toBe("Your home's templates Your home's templates didn't load. Couldn't reach Mercbot. Check your connection and try again. Try again");
    expect([text.includes("None yet."), failures]).toEqual([false, []]);
  });
});
