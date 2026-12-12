import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { attributes, rendered } from "./ssrRendered.js";

// The Address books part's cards (D-249), as a screen reader finds them: each account's card is a group named by its
// account and provider, and a provider it can't reach is a group named by the provider. The app's screen runtime is a
// stand-in answering the part's read.
vi.mock("vue-router", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
const { default: AppAddressBooks } = await import("../../src/components/apps/AppAddressBooks.vue");

const ALL = { provider: "Google", account: "pat@example.com", id: "contactGroups/myContacts", name: "My Contacts", count: 1204, primary: true, linked: null, status: null };
const WORK = { provider: "Outlook", account: "pat@work.example", id: "contacts", name: "Contacts", count: 12, primary: true, linked: null, status: null };

/** The part once its read answered `listed`: each group's name, in order. */
async function groupNames(listed) {
  const runtime = { version: "live", evaluate: (value) => value, loadAll: async () => {}, addressBooks: async () => listed };
  const { html } = await rendered(AppAddressBooks, { node: { type: "address_books", title: "Your address books" }, path: "content/1" }, (setup) => setup.read(), {
    provide: { [APP_SCREEN_KEY]: runtime }
  });
  return [...html.matchAll(/<div[^>]*\srole="group"[^>]*>/gu)].map(([tag]) => attributes(tag)["aria-label"]);
}

describe("the Address books part's cards", () => {
  it("each account's card is a group named by its account and its provider", async () => {
    expect(await groupNames({ books: [ALL, WORK], problems: [] })).toEqual(["pat@example.com, Google Contacts", "pat@work.example, Outlook"]);
  });

  it("a provider it can't reach is a group named by the provider", async () => {
    expect(await groupNames({ books: [], problems: [{ provider: "Outlook", problem: "There's no connected contacts account." }] })).toEqual(["Outlook"]);
  });
});
