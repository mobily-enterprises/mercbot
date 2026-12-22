import { afterEach, describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// In amazing mode no frame shows Classic's layout (D-322): while a home's page waits for its chats, and while the start
// page or the home's gate wait for the homes, the loading look is amazing mode's own background, with no sidebar's
// column; Classic's keeps it, so nothing jumps on the way to its shell. The mode is the device's, read before the first
// frame. The page is drawn before its opening asks for anything (no data yet); the shell is a stand-in.
vi.mock("@/components/mercbot/MercbotShell.vue", () => ({ default: { render: () => null } }));
vi.mock("@/components/mercbot/MercbotIntro.vue", () => ({ default: { render: () => null } }));
vi.mock("@/components/mercbot/MercbotAvatar.vue", () => ({ default: { render: () => null } }));
vi.mock("@/components/mercbot/homesApi.js", () => ({ useHomes: () => ({ load: async () => [] }) }));
const { default: HomePage } = await import("../../src/pages/w/[workspaceSlug]/index.vue");
const { default: MercbotShellLoading } = await import("../../src/components/mercbot/MercbotShellLoading.vue");
const { shellPreferences } = await import("../../src/components/mercbot/shellPreferences.js");

afterEach(() => {
  shellPreferences.mode = "";
});

describe("the loading look in amazing mode", () => {
  it("draws a home's page, before its chats arrive, with no Classic sidebar", async () => {
    shellPreferences.mode = "amazing";
    const { html } = await rendered(HomePage);
    expect(html).toContain('<div class="mb-shell-loading" role="status" aria-busy="true">');
    expect(html).not.toContain("mb-shell-loading__sidebar");
  });

  it("draws the homes' wait (the start page, the home's gate) with no Classic sidebar either", async () => {
    shellPreferences.mode = "amazing";
    expect((await rendered(MercbotShellLoading, { label: "Loading your home…" })).html).not.toContain("mb-shell-loading__sidebar");
  });

  it("keeps Classic's sidebar column for Classic, and before the mode is chosen", async () => {
    for (const mode of ["classic", ""]) {
      shellPreferences.mode = mode;
      expect((await rendered(MercbotShellLoading, { label: "Loading your home…" })).html).toContain('<div class="mb-shell-loading__sidebar"></div>');
    }
  });
});
