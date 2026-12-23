import { describe, expect, it, vi } from "vitest";
import { attributes, wordsIn } from "./ssrRendered.js";
import { renderedWithPresses } from "./ssrPresses.js";

// An account's line in Connect apps (D-110, D-111), for someone who may not change it (the list's canChange false: a
// member who didn't add it): its words and who added it, its Rename unavailable, and no bin and no Sign in again, which
// the line of an account they may change keeps. The apps' routes are stand-ins answering Google Drive with Kim's account
// and the person's own, both needing sign-in; the modal's dialog renders in place, as it does once open in a browser.
const server = vi.hoisted(() => ({ listed: null }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({ pluginsApi: { list: async () => server.listed }, openSignIn: () => {} }));
vi.mock("../../src/components/mercbot/homesApi.js", async () => {
  const { computed } = await import("vue");
  return { useHomes: () => ({ current: computed(() => ({ name: "Rossi family", role: "member" })) }) };
});
vi.mock("vue-router", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useRoute: () => ({ query: {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
vi.mock("../../src/components/mercbot/MercbotCredentialsForm.vue", () => ({ default: { name: "MercbotCredentialsForm", render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotAppPeople.vue", () => ({ default: { name: "MercbotAppPeople", render: () => null } }));
const { default: MercbotAppsModal } = await import("../../src/components/mercbot/MercbotAppsModal.vue");

const KIM = "kim@example.com";
const PAT = "pat@example.com";
const DRIVE = {
  id: "google-drive", name: "Google Drive", category: "Files", badge: "b", installed: true, oauth: { provider: "google" }, credentials: null,
  skills: [], actions: [], info: { capabilities: "Keep a home's files", developer: "Google", website: "" },
  accounts: [
    { id: "8", status: "needs-auth", label: KIM, addedBy: "Kim", canChange: false },
    { id: "7", status: "needs-auth", label: PAT, addedByYou: true, canChange: true }
  ]
};

/** Google Drive's page in Connect apps: each account line's HTML, by its address. */
async function lines() {
  server.listed = { plugins: [DRIVE], skills: [], managesHome: false };
  const { html } = await renderedWithPresses(MercbotAppsModal, { modelValue: true, appId: "google-drive" }, {
    drive: async (setup) => {
      await vi.waitFor(() => expect(setup.current?.id).toBe("google-drive"));
    }
  });
  const parts = html.split('data-testid="account-line"').slice(1);
  const kim = parts.find((part) => part.includes(`Rename ${KIM}`));
  const pat = parts.find((part) => part.includes(`Rename ${PAT}`));
  expect([Boolean(kim), Boolean(pat)], "Kim's and Pat's lines are drawn").toEqual([true, true]);
  return { kim, pat, html };
}
/** The attributes of the button labelled `label` in `part`, or null. */
const button = (part, label) => {
  const [tag] = part.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`, "u")) ?? [];
  return tag ? attributes(tag) : null;
};
/** The words of each button in `part`. */
const buttonWords = (part) => [...part.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/gu)].map(([, inside]) => inside.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim());

describe("an account's line for someone who may not change it", () => {
  it("says who uses it and who added it, and how it stands", async () => {
    const { html } = await lines();
    expect(wordsIn(html, /data-testid="account-line"/u)[0])
      .toBe(`${KIM} Everyone in Rossi family, and their bots, can use ${KIM}. Added by Kim. Needs sign-in`);
  });

  it("has its Rename unavailable", async () => {
    expect("disabled" in (button((await lines()).kim, `Rename ${KIM}`) ?? {})).toBe(true);
  });

  it("has no bin and no Sign in again", async () => {
    const { kim } = await lines();
    expect([button(kim, `Remove ${KIM}`), buttonWords(kim).filter((words) => words === "Sign in again")]).toEqual([null, []]);
  });
});

describe("an account's line for someone who may change it", () => {
  it("keeps its bin and Sign in again, and Rename", async () => {
    const { pat } = await lines();
    expect([button(pat, `Remove ${PAT}`) !== null, buttonWords(pat).includes("Sign in again"), "disabled" in (button(pat, `Rename ${PAT}`) ?? { disabled: "" })])
      .toEqual([true, true, false]);
  });
});
