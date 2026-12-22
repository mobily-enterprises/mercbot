import { beforeEach, describe, expect, it, vi } from "vitest";
import { reactive } from "vue";
import { nextTurn } from "./settle.js";

// Signing in from a bot's connect card in a chat (D-110, D-112): the explainer ends in the same Add account step as
// Connect apps, whose answer makes the account (the home's, D-111: only a label is sent, never who uses it), then signs
// it in; the card's chat is told, so its bot finishes its task by itself when the app is connected. On a phone, where
// the sign-in takes the tab, the chat is told before it leaves, and the sign-in comes back to that chat. A card that isn't waiting, or one with no chat open,
// tells nobody.
const server = vi.hoisted(() => ({ calls: [], failToTell: false, phone: false, refuseAdd: null }));
vi.mock("vue-router", () => ({ useRoute: () => reactive({ query: {} }), useRouter: () => ({ replace: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/mercbot/signInReturn.js", () => ({ listenForSignIns: () => () => {}, signInInThisTab: () => server.phone }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  pluginsApi: {
    list: async () => ({ plugins: [{ id: "google-drive", name: "Google Drive", installed: false, accounts: [] }], managesHome: true }),
    addAccount: async (...sent) => {
      const [pluginId, label] = sent;
      server.calls.push(`add ${pluginId} "${label}"${sent.length > 2 ? ` and ${JSON.stringify(sent.slice(2))}` : ""}`);
      await Promise.resolve();
      if (server.refuseAdd) throw server.refuseAdd;
      return { plugins: [{ id: pluginId, name: "Google Drive", installed: true, accounts: [{ id: "77", name: label }] }], accountId: "77" };
    }
  },
  // A sign-in from a card comes back to the card's chat when it takes the tab (signInReturn.js rememberWayBack).
  openSignIn: (_path, plugin, account, _router, how = {}) =>
    server.calls.push(`sign in ${plugin.id} account ${account.id}${how.cardChat ? ` back to chat ${how.cardChat}` : ""}`)
}));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    connectFromCard: async (chatId, messageId) => {
      server.calls.push(`tell chat ${chatId} card ${messageId}`);
      await Promise.resolve();
      if (server.failToTell) throw new Error("409");
      server.calls.push("chat told");
      return {};
    }
  }
}));
const { useConnectApps } = await import("../../src/components/mercbot/useConnectApps.js");

/** Connect apps with chat 8 open, or no chat. */
function connecting(currentChat = { id: "8", title: "Kitchen" }) {
  const failures = [];
  const apps = useConnectApps({ reportFailure: (text) => failures.push(text), currentChat: { value: currentChat } });
  return { apps, failures };
}

const card = (status) => ({ id: "41", body: { app: "Google Drive", ...(status ? { status } : {}) } });

beforeEach(() => Object.assign(server, { calls: [], failToTell: false, phone: false, refuseAdd: null }));

describe("signing in from a connect card", () => {
  it("adds the account the Add account step describes, signs it in, and tells the card's chat, whose bot carries on once it's connected", async () => {
    const { apps, failures } = connecting();
    await apps.explainConnect(card("waiting"));
    expect(apps.explainerOpen.value).toBe(true);
    await apps.continueConnect({ plugin: apps.explainerPlugin.value, label: "Work" });
    await nextTurn();
    expect(apps.explainerOpen.value).toBe(false);
    expect(server.calls).toEqual(['add google-drive "Work"', "tell chat 8 card 41", "sign in google-drive account 77 back to chat 8", "chat told"]);
    expect(failures).toEqual([]);

    // Once told, a second sign-in from the explainer doesn't tell it again.
    await apps.continueConnect({ plugin: apps.explainerPlugin.value, label: "" });
    expect(server.calls.slice(-2)).toEqual(['add google-drive ""', "sign in google-drive account 77"]);
  });

  it("on a phone, tells the chat before the sign-in takes the tab", async () => {
    server.phone = true;
    const { apps } = connecting();
    await apps.explainConnect(card("waiting"));
    await apps.continueConnect({ plugin: apps.explainerPlugin.value, label: "" });
    expect(server.calls).toEqual(['add google-drive ""', "tell chat 8 card 41", "chat told", "sign in google-drive account 77 back to chat 8"]);
  });

  it("tells nobody from an old card, or with no chat open", async () => {
    const { apps } = connecting();
    await apps.explainConnect(card(""));
    await apps.continueConnect({ plugin: apps.explainerPlugin.value, label: "" });
    expect(server.calls).toEqual(['add google-drive ""', "sign in google-drive account 77"]);

    server.calls = [];
    const nowhere = connecting(null);
    await nowhere.apps.explainConnect(card("waiting"));
    await nowhere.apps.continueConnect({ plugin: nowhere.apps.explainerPlugin.value, label: "" });
    expect(server.calls).toEqual(['add google-drive ""', "sign in google-drive account 77"]);
  });

  it("explains that a bot it couldn't tell won't carry on by itself", async () => {
    server.failToTell = true;
    const failing = connecting();
    await failing.apps.explainConnect(card("connecting"));
    await failing.apps.continueConnect({ plugin: failing.apps.explainerPlugin.value, label: "" });
    await nextTurn();
    expect(failing.failures).toEqual(["Your bot won't carry on by itself after you sign in. Ask it once you're connected."]);
  });

  it("an app each person reaches at their own address sends the address the Add account step was given (D-265)", async () => {
    const { apps } = connecting(null);
    const vibe64 = { id: "vibe64", name: "Vibe64", mcp: { address: { label: "Your Vibe64 workspace's address" } }, accounts: [] };
    await apps.continueConnect({ plugin: vibe64, label: "", address: "https://vibe64.example.com" });
    expect(server.calls).toEqual(['add vibe64 "" and ["https://vibe64.example.com"]', "sign in vibe64 account 77"]);
  });

  it("keeps the explainer open and busy while the account is added, and says a refused address in its step", async () => {
    server.refuseAdd = Object.assign(new Error("That isn't a Vibe64 address. Give your Vibe64 workspace's address, such as https://you.vibe64.example/mcp."), {
      status: 400,
      code: "integrations_connector_address_invalid"
    });
    const { apps, failures } = connecting();
    const vibe64 = { id: "vibe64", name: "Vibe64", mcp: { address: { label: "Your Vibe64 workspace's address" } }, accounts: [] };
    apps.explainerOpen.value = true;
    const adding = apps.continueConnect({ plugin: vibe64, label: "Work", address: "https://elsewhere.example" });
    expect([apps.explainerOpen.value, apps.explainerBusy.value]).toEqual([true, true]);
    await adding;
    expect([apps.explainerOpen.value, apps.explainerBusy.value, apps.explainerProblem.value]).toEqual([
      true, false, "That isn't a Vibe64 address. Give your Vibe64 workspace's address, such as https://you.vibe64.example/mcp."
    ]);
    expect([server.calls, failures]).toEqual([['add vibe64 "Work" and ["https://elsewhere.example"]'], []]);

    // The next try starts with nothing said, and once the account is added the explainer closes and it signs in.
    server.refuseAdd = null;
    const again = apps.continueConnect({ plugin: vibe64, label: "Work", address: "https://pat.vibe64.example" });
    expect(apps.explainerProblem.value).toBe("");
    await again;
    expect([apps.explainerOpen.value, server.calls.at(-1)]).toEqual([false, "sign in vibe64 account 77"]);
  });

  it("in amazing mode, signs in from the card's own account line at once, with no explainer, and tells the card's chat", async () => {
    const { apps, failures } = connecting();
    const drive = { id: "google-drive", name: "Google Drive", accounts: [] };
    await apps.connectFromCard(card("waiting"), { plugin: drive, label: "Work" });
    await nextTurn();
    expect([apps.explainerOpen.value, server.calls, failures]).toEqual([
      false, ['add google-drive "Work"', "tell chat 8 card 41", "sign in google-drive account 77 back to chat 8", "chat told"], []
    ]);
  });
});
