import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Reads that failed and say so, with Try again, which reads again: Settings → Spending's card, a template's page and a
// shared bot's page. A template that isn't there (a 404) says so, with nothing to try again. The routes are stand-ins
// that fail when the test says.
const server = vi.hoisted(() => ({ fails: [], reads: 0 }));
const answer = vi.hoisted(() => async (value) => {
  server.reads += 1;
  const failure = server.fails.shift();
  if (failure) throw Object.assign(new Error(`Request failed with status ${failure}.`), { status: failure });
  return value;
});
vi.mock("../../src/components/mercbot/accountApi.js", async (original) => ({
  ...(await original()),
  accountApi: { usage: () => answer({ month: "2026-12", monthNano: 2500000000, scope: "home" }) }
}));
const TEMPLATE = { slug: "bill-tracker", name: "Ledger", creator: "Mercbot", description: "Keeps the bills paid.", color: "#1E86FC", shape: "cloud", team: false };
vi.mock("../../src/components/templates/templatesApi.js", () => ({ templatesApi: { template: () => answer(TEMPLATE) } }));
vi.mock("vue-router", () => ({ useRoute: () => ({ params: { slug: "bill-tracker" } }) }));
vi.mock("@jskit-ai/auth-web/client", () => ({ useAuthStore: () => ({ authenticated: false }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("@jskit-ai/shell-web/client/composables/useShellAppBar", () => ({ useShellAppBar: () => {} }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/templates/TemplateAvatar.vue", () => none);
vi.mock("../../src/components/templates/TemplateContents.vue", () => none);
vi.mock("../../src/components/templates/TemplateTested.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => none);

const { default: AccountSettingsUsageSection } = await import("../../src/components/account/settings/AccountSettingsUsageSection.vue");
const { default: TemplatePage } = await import("../../src/components/templates/TemplatePage.vue");
const { default: TemplateShare } = await import("../../src/components/templates/TemplateShare.vue");
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** `component` mounted with its first read failing with `status`; its refs once that failure is in. */
async function failedOnce(component, status) {
  server.fails = [status];
  server.reads = 0;
  const mounted = bareMount(component);
  await settle();
  return mounted;
}

describe("a read that failed, with Try again", () => {
  it("is the spending card's: it says so, and shows this month's spending after Try again", async () => {
    const card = await failedOnce(AccountSettingsUsageSection, 503);
    expect([card.setup.usage, card.setup.failed]).toEqual([null, true]);
    await card.setup.load();
    expect([server.reads, card.setup.failed, card.setup.usage]).toEqual([2, false, { month: "2026-12", monthNano: 2500000000, scope: "home" }]);
    card.unmount();
  });

  it.each([
    ["a template's page", TemplatePage, "This template couldn't be loaded."],
    ["a shared bot's page", TemplateShare, "This bot couldn't be loaded."]
  ])("is %s: it says it couldn't be loaded, and shows it after Try again", async (_name, component, said) => {
    const page = await failedOnce(component, 503);
    expect([page.setup.failed, page.setup.retryable]).toEqual([said, true]);
    await page.setup.load();
    expect([server.reads, page.setup.failed, page.setup.template]).toEqual([2, "", TEMPLATE]);
    page.unmount();
  });

  it.each([
    ["a template's page", TemplatePage, "There's no bot template here."],
    ["a shared bot's page", TemplateShare, "There's no bot at this link. It may have been removed."]
  ])("isn't on %s when nothing is there: it says so, with nothing to try again", async (_name, component, said) => {
    const page = await failedOnce(component, 404);
    expect([page.setup.failed, page.setup.retryable]).toEqual([said, false]);
    page.unmount();
  });
});
