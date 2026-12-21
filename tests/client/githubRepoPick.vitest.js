import { describe, expect, it, vi } from "vitest";
import { rendered, textOf } from "./ssrRendered.js";

// Choosing another repository on a bot's GitHub card (D-128): the person's repositories that Mercbot's GitHub App
// reaches, found by name. With nothing typed and none at all, it says the App reaches none of theirs yet; with words
// that match none, that none matches them; a search the server refused says its own sentence, one that failed on the way
// Mercbot's. The repositories route is a stand-in: `page` is its answer, `refusal` what it throws.
const route = vi.hoisted(() => ({ page: { repositories: [], next: null, installUrl: "https://github.com/apps/mercbot/installations/new" }, refusal: null }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  pluginsApi: { githubRepositories: async () => { if (route.refusal) throw route.refusal; return route.page; } }
}));
const { default: MercbotGithubRepoPick } = await import("../../src/components/mercbot/MercbotGithubRepoPick.vue");

async function searched(words, refusal = null) {
  route.refusal = refusal;
  const { html } = await rendered(MercbotGithubRepoPick, { proposed: { fullName: "anna/kitchen", private: true, write: true }, open: true }, async (setup) => {
    Object.assign(setup, { searching: true, words });
    await setup.look();
  });
  route.refusal = null;
  return textOf(html.slice(html.indexOf('class="mb-github-pick__search"')).replace(/^[^>]*>/u, ""));
}

describe("choosing another repository", () => {
  it("says the App reaches none of the person's repositories yet when nothing is typed and none came", async () => {
    expect(await searched("")).toBe("Mercbot's GitHub App reaches none of your repositories yet. Choose the repositories Mercbot's GitHub App reaches, on GitHub Keep anna/kitchen");
  });

  it("says none matches the words typed when they match none", async () => {
    expect(await searched("garden")).toBe("None of yours matches “garden”. Choose the repositories Mercbot's GitHub App reaches, on GitHub Keep anna/kitchen");
  });

  it("says the server's refusal", async () => {
    expect(await searched("", Object.assign(new Error("GitHub isn't connected for you. Connect it in Connect accounts."), { status: 409, code: "integrations_github_not_connected" })))
      .toBe("GitHub isn't connected for you. Connect it in Connect accounts. Keep anna/kitchen");
  });

  it("says the repositories couldn't be loaded when the request failed on the way", async () => {
    expect(await searched("", Object.assign(new Error("Failed to fetch"), { status: 0 }))).toBe("Your repositories couldn't be loaded. Couldn't reach Mercbot. Check your connection and try again. Keep anna/kitchen");
  });
});
