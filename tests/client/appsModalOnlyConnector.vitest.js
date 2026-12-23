import { describe, expect, it, vi } from "vitest";
import { attributes, wordsIn } from "./ssrRendered.js";
import { renderedWithPresses } from "./ssrPresses.js";

// "Only I can send or change things with this account" on an account's line in Connect apps (D-319): the switch is the
// person's who connected the account (`addedByYou`), whoever else may change the account; everyone else reads, while it
// is on, who alone sends or changes things with it. The apps' routes are stand-ins answering Gmail with Kim's account
// and the person's own; the modal's dialog renders in place, as it does once open in a browser.
const server = vi.hoisted(() => ({ listed: null }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({ pluginsApi: { list: async () => server.listed }, openSignIn: () => {} }));
vi.mock("../../src/components/mercbot/homesApi.js", async () => {
  const { computed } = await import("vue");
  return { useHomes: () => ({ current: computed(() => ({ name: "Rossi family", role: "owner" })) }) };
});
vi.mock("vue-router", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useRoute: () => ({ query: {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
vi.mock("../../src/components/mercbot/MercbotCredentialsForm.vue", () => ({ default: { name: "MercbotCredentialsForm", render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotAppPeople.vue", () => ({ default: { name: "MercbotAppPeople", render: () => null } }));
const { default: MercbotAppsModal } = await import("../../src/components/mercbot/MercbotAppsModal.vue");

const KIM = "kim@example.com";
const PAT = "pat@example.com";
const SWITCH = "Only I can send or change things with this account";

/**
 * Gmail's page in Connect apps for Pat, an owner of the home (so `canChange` on both lines): each account line's HTML,
 * by its address, with Kim's switch and Pat's as given.
 */
async function lines({ kim = false, pat = false } = {}) {
  server.listed = {
    plugins: [{
      id: "gmail", name: "Gmail", category: "Email", badge: "b", installed: true, oauth: { provider: "google" }, credentials: null,
      skills: [], actions: [], info: { capabilities: "Mail", developer: "Google", website: "" },
      accounts: [
        { id: "8", name: "", status: "connected", label: KIM, addedBy: "Kim", canChange: true, onlyConnectorWrites: kim },
        { id: "7", name: "", status: "connected", label: PAT, addedByYou: true, canChange: true, onlyConnectorWrites: pat }
      ]
    }],
    skills: [],
    managesHome: true
  };
  const { html } = await renderedWithPresses(MercbotAppsModal, { modelValue: true, appId: "gmail" }, {
    drive: async (setup) => {
      await vi.waitFor(() => expect(setup.current?.id).toBe("gmail"));
    }
  });
  const parts = html.split('data-testid="account-line"').slice(1);
  const kimLine = parts.find((part) => part.includes(`Rename ${KIM}`));
  const patLine = parts.find((part) => part.includes(`Rename ${PAT}`));
  expect([Boolean(kimLine), Boolean(patLine)], "Kim's and Pat's lines are drawn").toEqual([true, true]);
  return { kim: kimLine, pat: patLine };
}

/** The attributes of each switch in `part`. */
const switches = (part) => [...part.matchAll(/<button[^>]*role="switch"[^>]*>/gu)].map(([tag]) => attributes(tag));
/** The line's words, as a person reads them. */
const words = (part) => wordsIn(`<div data-testid="account-line"${part}`, /data-testid="account-line"/u)[0];

describe("the switch of the person who connected an account", () => {
  it("is on the line of the account they connected, as it stands", async () => {
    const off = switches((await lines({ pat: false })).pat);
    const on = switches((await lines({ pat: true })).pat);
    expect([off.map((tag) => [tag["aria-label"], tag["aria-checked"]]), on.map((tag) => tag["aria-checked"])])
      .toEqual([[[`${SWITCH} (${PAT})`, "false"]], ["true"]]);
  });

  it("isn't on the line of an account someone else connected, even for the home's owner", async () => {
    expect(switches((await lines()).kim)).toEqual([]);
  });
});

describe("what everyone else reads", () => {
  it("says, while it's on, who alone sends or changes things with the account", async () => {
    expect(words((await lines({ kim: true })).kim)).toContain("Added by Kim. Only Kim can send or change things with it.");
  });

  it("says nothing of it while it's off", async () => {
    expect(words((await lines({ kim: false })).kim)).not.toContain("can send or change things");
  });
});
