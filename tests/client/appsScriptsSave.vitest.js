import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";
import { buttonNamed, rendered } from "./ssrRendered.js";

// The Scripts tab's web addresses (D-35) as owners and admins save them, and the tab's words when there is nothing to
// list or the person can't change it. A stored secret header is never sent back to the page: left empty, Save sends it
// as null, and the server keeps its secret. The scripts routes are stand-ins: what they answer is set per test, and
// Save's body is noted as sent. The tab reads its scripts as it's shown (onMounted, as the server render's prefetch).
vi.mock("vue", async (importOriginal) => {
  const vue = await importOriginal();
  const onMounted = (hook) => (vue.getCurrentInstance()?.type.__name === "AppsScripts" && globalThis.__ssrScripts ? vue.onServerPrefetch(hook) : vue.onMounted(hook));
  return { ...vue, onMounted };
});
const server = vi.hoisted(() => ({ listed: null, sent: [], refusal: null }));
vi.mock("vue-router", () => ({ useRoute: () => ({ params: {}, path: "/" }), useRouter: () => ({ push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/apps/AppTile.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    homeScripts: async () => server.listed,
    setWebAccess: async (entries) => {
      server.sent.push(entries);
      if (server.refusal) throw server.refusal;
      return { webAccess: entries.map((entry) => ({ origin: entry.origin, secretHeaders: Object.keys(entry.headers) })) };
    }
  }
}));
const { default: AppsScripts } = await import("../../src/components/apps/AppsScripts.vue");

const SCRIPT = { id: "s1", key: "weekly_total", summary: "Adds up the week", kind: "query", app: { slug: "shop", name: "Shop" }, lastRun: null };
const KEPT = { origin: "https://api.example.com", secretHeaders: ["X-Api-Key"] };

/** The tab as owners and admins see it, its addresses read: what it said and what Save sent. */
async function savedTab(webAccess, refusal = null) {
  Object.assign(server, { listed: { scripts: [SCRIPT], webAccess, canManage: true }, sent: [], refusal });
  const said = [];
  const tab = bareMount(AppsScripts, { onNotify: (text, colour) => said.push([text, colour]) });
  await promiseSteps();
  return { tab, said };
}

describe("the Scripts tab's Save", () => {
  it("sends a stored header left empty as null, so the server keeps its secret", async () => {
    const { tab } = await savedTab([KEPT]);
    await tab.setup.save();
    expect(server.sent).toEqual([[{ origin: "https://api.example.com", headers: { "X-Api-Key": null } }]]);
    tab.unmount();
  });

  it("sends a stored header's new secret when one is typed over it", async () => {
    const { tab } = await savedTab([KEPT]);
    tab.setup.entries[0].headers[0].value = "fake-replacement-value";
    await tab.setup.save();
    expect(server.sent).toEqual([[{ origin: "https://api.example.com", headers: { "X-Api-Key": "fake-replacement-value" } }]]);
    tab.unmount();
  });

  it("sends a new header by its trimmed name with its secret", async () => {
    const { tab } = await savedTab([KEPT]);
    tab.setup.entries[0].headers.push({ name: "  X-Team  ", value: "fake-team-value", kept: false });
    await tab.setup.save();
    expect(server.sent).toEqual([[{ origin: "https://api.example.com", headers: { "X-Api-Key": null, "X-Team": "fake-team-value" } }]]);
    tab.unmount();
  });

  it("sends each address trimmed, leaving out an address left empty and a header with no name", async () => {
    const { tab } = await savedTab([]);
    tab.setup.entries.push(
      { origin: "  https://maps.example.com  ", headers: [{ name: "   ", value: "fake-orphan-value", kept: false }] },
      { origin: "   ", headers: [{ name: "X-Key", value: "fake-key-value", kept: false }] }
    );
    await tab.setup.save();
    expect(server.sent).toEqual([[{ origin: "https://maps.example.com", headers: {} }]]);
    tab.unmount();
  });

  it("says the addresses are saved, and lists them as the server keeps them", async () => {
    const { tab, said } = await savedTab([KEPT]);
    tab.setup.entries[0].headers.push({ name: "X-Team", value: "fake-team-value", kept: false });
    await tab.setup.save();
    expect([said, tab.setup.entries]).toEqual([
      [["Saved. Scripts can call these addresses.", undefined]],
      [{ origin: "https://api.example.com", headers: [{ name: "X-Api-Key", value: "", kept: true }, { name: "X-Team", value: "", kept: true }], unreadable: false }]
    ]);
    tab.unmount();
  });

  it("says the server's own words, in the error colour, when it refused the list", async () => {
    const refusal = Object.assign(new Error("Only https addresses can be called."), { status: 400, code: "apps_web_access_https" });
    const { tab, said } = await savedTab([KEPT], refusal);
    await tab.setup.save();
    expect([said, tab.setup.saving]).toEqual([[["Only https addresses can be called.", "error"]], false]);
    tab.unmount();
  });

  it("says that couldn't be saved, in the error colour, when the server failed", async () => {
    const { tab, said } = await savedTab([KEPT], Object.assign(new Error("Request failed with status 502."), { status: 502 }));
    await tab.setup.save();
    expect(said).toEqual([["That couldn't be saved. Something went wrong on Mercbot's side. Try again.", "error"]]);
    tab.unmount();
  });
});

/** The Scripts tab as drawn once it has read `listed`: its words, and its Save button. */
async function drawn(listed) {
  server.listed = listed;
  globalThis.__ssrScripts = true;
  try {
    const { html, text } = await rendered(AppsScripts);
    return { text, save: buttonNamed(html, "Save") };
  } finally {
    delete globalThis.__ssrScripts;
  }
}

describe("the Scripts tab's words", () => {
  it("says there are no scripts yet, and how they come, in a home with none", async () => {
    const { text } = await drawn({ scripts: [], webAccess: [KEPT], canManage: true });
    expect(text).toContain("No scripts yet. Ask the Builder for logic that formulas can't express: it writes scripts with tests, and you'll find them here and in each app's Logic tab.");
  });

  it("says scripts can't call outside services while no address is listed", async () => {
    const { text } = await drawn({ scripts: [SCRIPT], webAccess: [], canManage: true });
    expect(text).toContain("None yet: scripts can't call outside services.");
  });

  it("tells a member who isn't an owner or admin who can change the list, with no Save", async () => {
    const { text, save } = await drawn({ scripts: [SCRIPT], webAccess: [KEPT], canManage: false });
    expect([text.endsWith("Only the home's owners and admins can change this list."), save]).toEqual([true, null]);
  });

  it("offers owners and admins Save, not the line about who can change it", async () => {
    const { text, save } = await drawn({ scripts: [SCRIPT], webAccess: [KEPT], canManage: true });
    expect([text.includes("Only the home's owners and admins can change this list."), save === null]).toEqual([false, false]);
  });
});
