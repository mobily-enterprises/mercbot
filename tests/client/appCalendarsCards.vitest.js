import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { attributes, rendered } from "./ssrRendered.js";

// The Calendars part's cards (D-246), as a screen reader finds them: each account's card is a group named by its account
// and provider, and a provider it can't reach is a group named by the provider. The app's screen runtime is a stand-in
// answering the part's read.
vi.mock("vue-router", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
const { default: AppCalendars } = await import("../../src/components/apps/AppCalendars.vue");

const FAMILY = { provider: "Google", account: "pat@example.com", id: "family@group", name: "Family", colour: "#9fe1e7", primary: false, writable: true, linked: null, status: null };
const WORK = { provider: "Outlook", account: "pat@work.example", id: "cal-1", name: "Work", colour: "#e74856", primary: true, writable: true, linked: null, status: null };

/** The part once its read answered `listed`: each group's name, in order. */
async function groupNames(listed) {
  const runtime = { version: "live", evaluate: (value) => value, loadAll: async () => {}, calendars: async () => listed };
  const { html } = await rendered(AppCalendars, { node: { type: "calendars", title: "Your calendars" }, path: "content/1" }, (setup) => setup.read(), {
    provide: { [APP_SCREEN_KEY]: runtime }
  });
  return [...html.matchAll(/<div[^>]*\srole="group"[^>]*>/gu)].map(([tag]) => attributes(tag)["aria-label"]);
}

describe("the Calendars part's cards", () => {
  it("each account's card is a group named by its account and its provider", async () => {
    expect(await groupNames({ calendars: [FAMILY, WORK], problems: [] })).toEqual(["pat@example.com, Google Calendar", "pat@work.example, Outlook"]);
  });

  it("a provider it can't reach is a group named by the provider", async () => {
    expect(await groupNames({ calendars: [], problems: [{ provider: "Outlook", problem: "There's no connected calendar account." }] })).toEqual(["Outlook"]);
  });
});
