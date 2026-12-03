import { describe, expect, it, vi } from "vitest";
import { loadCatalogue } from "../../packages/integrations/src/server/catalogue.js";
import { bareMount } from "./bareMount.js";

// Connect apps (the Apps modal, the connect page, an app's explainer) shows the release's catalogue of hundreds of apps
// with the home's state of each. It reads the catalogue once a page, by its version (GET /api/plugins/catalogue?v=, which
// the browser keeps until a release names another), and on each open and after each change only the home's state
// (`state=1`): the apps with something of the home's. It puts them together by the routes' rule (registerRoutes.js
// listPlugins; tests/server/characterization/pluginsAnswers.integration.test.js proves the server's halves make its
// whole list), so the screen shows exactly what the whole list said. The server is a stand-in answering as the routes
// do, from the release's real catalogue, counting each request and the bytes of its answer.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
const server = vi.hoisted(() => ({ handle: null, sent: [] }));
vi.mock("../../src/components/mercbot/httpClient.js", () => ({
  httpClient: {
    request: async (path, options = {}) => {
      const answer = server.handle(options.method || "GET", path);
      const body = JSON.stringify(answer);
      server.sent.push({ request: `${options.method || "GET"} ${path}`, bytes: body.length });
      return JSON.parse(body);
    }
  }
}));
vi.mock("../../src/components/mercbot/homesApi.js", async () => {
  const { computed } = await import("vue");
  return { useHomes: () => ({ current: computed(() => ({ name: "Rossi family", role: "owner" })) }) };
});
vi.mock("vuetify", async () => {
  const { ref } = await import("vue");
  return { useDisplay: () => ({ width: ref(1200), smAndDown: ref(false) }) };
});
vi.mock("vue-router", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useRoute: () => ({ query: {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");
const { default: MercbotAppsModal } = await import("../../src/components/mercbot/MercbotAppsModal.vue");

const catalogue = await loadCatalogue();
const VERSION = "release-catalogue";
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The home's apps: Gmail on its list with an account, everything else as the catalogue has it. */
function startServer() {
  const home = new Map([["gmail", { id: "gmail", installed: true, canRemove: true, accounts: [{ id: "7", name: "Work", label: "pat@example.com", status: "connected" }] }]]);
  const entry = (id) => catalogue.find((found) => found.id === id);
  const stateOf = (id) => ({ ...home.get(id), ...(entry(id).actions?.length && !home.get(id)?.actions ? { actions: entry(id).actions.map((action) => ({ ...action, enabled: true })) } : {}) });
  const whole = () => catalogue.map((found) => ({
    ...found,
    installed: false,
    canRemove: false,
    accounts: [],
    ...(found.actions?.length ? { actions: found.actions.map((action) => ({ ...action, enabled: true })) } : {}),
    ...(found.soon ? { wanted: false } : {}),
    ...(home.has(found.id) ? stateOf(found.id) : {})
  }));
  const extras = { skills: [], pasteSignIn: false, managesHome: true };
  const listAnswer = (path) => (path.endsWith("state=1")
    ? { plugins: [...home.keys()].map(stateOf), ...extras, catalogue: VERSION }
    : { plugins: whole(), ...extras });
  server.sent = [];
  server.handle = (method, path) => {
    if (method === "GET" && path === `/api/plugins/catalogue?v=${VERSION}`) return { plugins: catalogue };
    const [route] = path.split("?");
    if (method === "GET" && route === "/api/w/rossi/plugins") return listAnswer(path);
    if (method === "POST" && route === "/api/w/rossi/plugins/notion/install") {
      home.set("notion", { id: "notion", installed: true, canRemove: true, accounts: [] });
      return listAnswer(path);
    }
    throw new Error(`The stand-in server has no ${method} ${path}`);
  };
  return { whole };
}

/** What was sent since `from`, and the bytes it was answered with. */
const since = (from) => {
  const sent = server.sent.slice(from);
  return { requests: sent.map((entry) => entry.request), bytes: sent.reduce((sum, entry) => sum + entry.bytes, 0) };
};

describe("Connect apps reads the release's catalogue once a page and the home's state on each open and change", () => {
  it("opens with the home's state and the catalogue it names, and opens again with the state alone, showing the whole list each time", async () => {
    setCurrentHome("rossi");
    const { whole } = startServer();
    const page = bareMount(MercbotAppsModal, { modelValue: true, onFailure: () => {} });
    await settled();
    const first = since(0);
    expect(first.requests).toEqual(["GET /api/w/rossi/plugins?state=1", `GET /api/plugins/catalogue?v=${VERSION}`]);
    expect(page.setup.plugins).toEqual(whole());

    const from = server.sent.length;
    await page.setup.load();
    const again = since(from);
    expect(again.requests).toEqual(["GET /api/w/rossi/plugins?state=1"]);
    expect(page.setup.plugins).toEqual(whole());
    console.log(`MEASURE Connect apps: first open ${first.requests.length} requests ${first.bytes} bytes; a later open ${again.requests.length} request ${again.bytes} bytes; the whole list is ${JSON.stringify({ plugins: whole() }).length} bytes`);
    page.unmount();
  });

  it("answers a change with the home's state, and shows the whole list as it now stands", async () => {
    setCurrentHome("rossi");
    const { whole } = startServer();
    const page = bareMount(MercbotAppsModal, { modelValue: true, onFailure: () => {} });
    await settled();
    const from = server.sent.length;
    await page.setup.install(page.setup.plugins.find((plugin) => plugin.id === "notion"));
    const change = since(from);
    expect(change.requests).toEqual(["POST /api/w/rossi/plugins/notion/install?state=1"]);
    expect(page.setup.plugins).toEqual(whole());
    expect(page.setup.plugins.find((plugin) => plugin.id === "notion").installed).toBe(true);
    console.log(`MEASURE Connect apps: a change ${change.requests.length} request ${change.bytes} bytes`);
    page.unmount();
  });
});

describe("Connect apps' words", () => {
  // "The vault" is Mercbot's own (Settings → Vault, help/vault.md): an app that keeps logins in a vault of its own says
  // whose, so a password manager's page never reads as the place Mercbot keeps them.
  it("names whose vault an app means, as the vault alone is Mercbot's", () => {
    const vaults = catalogue.filter((app) => /\bvault\b/iu.test(app.description));
    expect(vaults.map((app) => app.id)).toEqual(["bitwarden"]);
    for (const app of vaults) expect(app.description).toBe(`Let your bot sign in to sites with logins from your ${app.name} vault.`);
  });
});
