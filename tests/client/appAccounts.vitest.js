import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";

// The home's accounts on an app's page in Connect apps (useAppAccounts.js, D-110, D-111, D-265): Add account makes the
// account, with the address the step was given for an app each person reaches at their own, then signs in the account
// the answer made; a name edited in place is saved only when it's new and not empty. The HTTP client is a stand-in
// recording each request to the home's routes and answering as they do (packages/integrations registerRoutes.js: the
// home's state of its apps and the catalogue's version, read once a page).
const sent = vi.hoisted(() => []);
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({
  ...(await importOriginal()),
  createHttpClient: () => ({
    request: async (url, options = {}) => {
      if (url.startsWith("/api/plugins/catalogue")) return { plugins: [{ id: "vibe64", name: "Vibe64" }] };
      sent.push([options.method || "GET", url, options.body]);
      const name = options.body?.name ?? "";
      return { plugins: [{ id: "vibe64", installed: true, accounts: [{ id: "77", name }] }], catalogue: "c1", ...(options.method === "POST" ? { accountId: "77" } : {}) };
    }
  })
}));

const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");
const { useAppAccounts } = await import("../../src/components/mercbot/useAppAccounts.js");

/** An app's page's accounts in the Rossis' home, noting what it signs in and the failures it tells. */
function accountsPage() {
  setCurrentHome("rossi");
  sent.length = 0;
  const signedIn = [];
  const failures = [];
  const plugins = ref([]);
  const accounts = useAppAccounts({ plugins, signIn: (plugin, account) => signedIn.push([plugin.id, account.id]), onFailure: (error) => failures.push(error) });
  return { accounts, plugins, signedIn, failures };
}

describe("an app's accounts in Connect accounts", () => {
  it("adds an account with the address the Add account step was given, then signs in the account made (D-265)", async () => {
    const { accounts, plugins, signedIn, failures } = accountsPage();
    accounts.addingAccount.value = true;
    await accounts.addAccount({ id: "vibe64" }, { label: "", address: "https://vibe64.example.com" });
    expect(sent).toEqual([["POST", "/api/w/rossi/plugins/vibe64/accounts?state=1", { name: "", address: "https://vibe64.example.com" }]]);
    expect([signedIn, accounts.addingAccount.value, accounts.adding.value, plugins.value[0].accounts, failures]).toEqual([[["vibe64", "77"]], false, false, [{ id: "77", name: "" }], []]);
  });

  it("adds an account by its label alone for an app everyone reaches at one address", async () => {
    const { accounts } = accountsPage();
    await accounts.addAccount({ id: "vibe64" }, { label: "Work" });
    expect(sent).toEqual([["POST", "/api/w/rossi/plugins/vibe64/accounts?state=1", { name: "Work" }]]);
  });

  it("saves nothing for a name edited in place to the same name or an empty one", async () => {
    const { accounts } = accountsPage();
    const work = { id: "77", name: "Work" };
    for (const typed of ["  Work ", "   "]) {
      accounts.startAccountRename(work);
      accounts.accountName.value = typed;
      await accounts.commitAccountRename(work);
    }
    expect(sent).toEqual([]);
  });

  it("saves a name edited in place, trimmed", async () => {
    const { accounts, plugins } = accountsPage();
    const work = { id: "77", name: "Work" };
    accounts.startAccountRename(work);
    accounts.accountName.value = " Office ";
    await accounts.commitAccountRename(work);
    expect([sent, accounts.renamingAccountId.value, plugins.value[0].accounts]).toEqual([[["PATCH", "/api/w/rossi/plugin-accounts/77?state=1", { name: "Office" }]], "", [{ id: "77", name: "Office" }]]);
  });

  it("removes an account once for two presses of Remove, saying it's removing until the answer, its question kept meanwhile", async () => {
    const { accounts, failures } = accountsPage();
    accounts.removingAccount.value = "77";
    const first = accounts.removeAccount({ id: "77" });
    const second = accounts.removeAccount({ id: "77" });
    expect([accounts.removing.value, accounts.removingAccount.value]).toEqual(["77", "77"]);
    await Promise.all([first, second]);
    expect(sent).toEqual([["DELETE", "/api/w/rossi/plugin-accounts/77?state=1", undefined]]);
    expect([accounts.removing.value, accounts.removingAccount.value, failures]).toEqual(["", "", []]);
  });
});
