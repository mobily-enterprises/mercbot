import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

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
  const app = createSSRApp({ render: () => h(MercbotGithubRepoPick, { proposed: { fullName: "anna/kitchen", private: true, write: true }, open: true }) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.mixin({
    async serverPrefetch() {
      if (this.$.type !== MercbotGithubRepoPick) return;
      Object.assign(this.$.setupState, { searching: true, words });
      await this.$.setupState.look();
    }
  });
  const html = (await renderToString(app)).replaceAll("&#39;", "'");
  route.refusal = null;
  return html.slice(html.indexOf('class="mb-github-pick__search"')).replace(/^[^>]*>/u, "").replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim();
}

describe("choosing another repository", () => {
  it("says the App reaches none of the person's repositories yet when nothing is typed and none came", async () => {
    expect(await searched("")).toBe("Mercbot's GitHub App reaches none of your repositories yet. Choose the repositories Mercbot's GitHub App reaches, on GitHub Keep anna/kitchen");
  });

  it("says none matches the words typed when they match none", async () => {
    expect(await searched("garden")).toBe("None of yours matches “garden”. Choose the repositories Mercbot's GitHub App reaches, on GitHub Keep anna/kitchen");
  });

  it("says the server's refusal", async () => {
    expect(await searched("", Object.assign(new Error("GitHub isn't connected for you. Connect it in Connect apps."), { status: 409, code: "integrations_github_not_connected" })))
      .toBe("GitHub isn't connected for you. Connect it in Connect apps. Keep anna/kitchen");
  });

  it("says the repositories couldn't be loaded when the request failed on the way", async () => {
    expect(await searched("", Object.assign(new Error("Failed to fetch"), { status: 0 }))).toBe("Your repositories couldn't be loaded. Try again. Keep anna/kitchen");
  });
});
