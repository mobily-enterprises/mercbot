import { describe, expect, it, vi } from "vitest";
import { renderedWithPresses } from "./ssrPresses.js";
import { attributes, rendered, textOf } from "./ssrRendered.js";

// What a screen reader finds in the account menu's Spending box and in Connect apps: the box is a group named Spending,
// as its row is (MercbotSpendingBox.vue, D-73); the Add account step is a form named Add account, as the button that
// opens it says (MercbotAddAccount.vue, D-110); and an app's Information pairs each fact with its value, a description
// list of a term and its definition for each (MercbotAppsModal.vue). The apps' routes are stand-ins; the modal's dialog
// renders its content in place, as it does once it's open in a browser; v-pending is a browser's.
const server = vi.hoisted(() => ({ listed: null }));
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
vi.mock("../../src/components/mercbot/signInReturn.js", () => ({ signInInThisTab: () => false }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({ pluginsApi: { list: async () => server.listed }, openSignIn: () => {} }));
vi.mock("../../src/components/mercbot/homesApi.js", async () => {
  const { computed } = await import("vue");
  return { useHomes: () => ({ current: computed(() => ({ name: "Rossi family", role: "owner" })) }) };
});
vi.mock("vue-router", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useRoute: () => ({ query: {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
const { default: MercbotSpendingBox } = await import("../../src/components/mercbot/MercbotSpendingBox.vue");
const { default: MercbotAddAccount } = await import("../../src/components/mercbot/MercbotAddAccount.vue");
const { default: MercbotAppsModal } = await import("../../src/components/mercbot/MercbotAppsModal.vue");

const SPENDING = { figure: "$2.50", month: "December", note: "Everyone in this home", attention: false, items: ["See spending"] };
const DRIVE = {
  id: "google-drive", name: "Google Drive", category: "Files", badge: "b", installed: false, oauth: { provider: "google" }, credentials: null,
  skills: [], actions: [], accounts: [], info: { capabilities: "Read and save files", developer: "Google", website: "https://drive.google.com" }
};

describe("the account menu's Spending box, as a screen reader finds it", () => {
  it("is a group named Spending", async () => {
    const box = attributes(/<div[^>]*class="mb-spending[ "][^>]*>/u.exec((await rendered(MercbotSpendingBox, { spending: SPENDING })).html)?.[0] || "");
    expect([box.role, box["aria-label"]]).toEqual(["group", "Spending"]);
  });
});

describe("the Add account step, as a screen reader finds it", () => {
  it("is a form named Add account", async () => {
    const form = attributes(/<form[^>]*>/u.exec((await rendered(MercbotAddAccount, { plugin: DRIVE, homeName: "Rossi family" })).html)?.[0] || "");
    expect(form["aria-label"]).toBe("Add account");
  });
});

describe("an app's Information in Connect accounts, as a screen reader finds it", () => {
  it("is a description list holding each fact as its term, then its definition", async () => {
    server.listed = { plugins: [DRIVE], skills: [], managesHome: true };
    const { html } = await renderedWithPresses(MercbotAppsModal, { modelValue: true, appId: DRIVE.id }, {
      drive: async (setup) => {
        await vi.waitFor(() => expect(setup.current?.id).toBe(DRIVE.id));
      }
    });
    const list = /<h3[^>]*>Information<\/h3>\s*<dl[^>]*>([\s\S]*?)<\/dl>/u.exec(html)?.[1] || "";
    // Each fact's own group (a div, as a description list allows): its term and its definition, nothing else.
    const pairs = [...list.matchAll(/<div[^>]*>\s*<dt>([\s\S]*?)<\/dt>\s*<dd>([\s\S]*?)<\/dd>\s*<\/div>/gu)].map(([, term, value]) => [textOf(term), textOf(value)]);
    expect(pairs).toEqual([
      ["Capabilities", "Read and save files"],
      ["Developer", "Google"],
      ["Category", "Files"],
      ["Website", "https://drive.google.com"],
      ["Availability", "Not added yet"]
    ]);
  });
});
