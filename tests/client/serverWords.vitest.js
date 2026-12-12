import { computed, nextTick, ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// A request that failed, said where it failed: a refusal in the server's own sentence, and the place's own words when
// the server said nothing a person can read (the transport's "Failed to fetch", a hidden "Internal server error.", a
// bare status). Each place is mounted with its request standing in (accountApi.js saidByServer is the rule they share).
const api = vi.hoisted(() => ({}));
/** A routes module's stand-in: each call is `api`'s of that name, or one that never answers. */
const standIn = vi.hoisted(() => () => new Proxy({}, { get: (_target, name) => api[name] || (() => new Promise(() => {})) }));
vi.mock("../../src/components/mercbot/accountApi.js", async (original) => ({ ...(await original()), accountApi: standIn() }));
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({ ...(await original()), storageApi: standIn() }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({ pluginsApi: standIn(), openSignIn: () => {} }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: standIn() }));
vi.mock("../../src/components/mercbot/homesApi.js", async (original) => ({
  ...(await original()),
  useHomes: () => ({ create: (...args) => api.createHome(...args), manages: computed(() => true), load: async () => [], addressTaken: async () => false })
}));
vi.mock("vuetify", () => ({ useDisplay: () => ({ width: { value: 1280 } }) }));
vi.mock("vue-router", () => ({ useRouter: () => ({ push: async () => {} }), useRoute: () => ({ query: {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));

const { default: MercbotVaultItemDialog } = await import("../../src/components/mercbot/MercbotVaultItemDialog.vue");
const { default: MercbotSettingsFiles } = await import("../../src/components/mercbot/MercbotSettingsFiles.vue");
const { default: MercbotVaultPhoto } = await import("../../src/components/mercbot/MercbotVaultPhoto.vue");
const { default: MercbotCredentialsForm } = await import("../../src/components/mercbot/MercbotCredentialsForm.vue");
const { default: MercbotNewHomeDialog } = await import("../../src/components/mercbot/MercbotNewHomeDialog.vue");
const { default: MercbotRequestPace } = await import("../../src/components/mercbot/MercbotRequestPace.vue");
const { default: MercbotPageShare } = await import("../../src/components/mercbot/MercbotPageShare.vue");
const { useBotInstructions } = await import("../../src/components/mercbot/useBotInstructions.js");

/** An error as JSKIT's HTTP client throws it. */
const failed = (status, message, code = null) => Object.assign(new Error(message), { status, code, params: {} });
const HIDDEN = failed(500, "Internal server error.");
const OFFLINE = Object.assign(new TypeError("Failed to fetch"), { status: 0 });

beforeEach(() => {
  for (const name of Object.keys(api)) delete api[name];
});

/** What a place shows after `act` fails with each of `errors`, read by `shown`. */
async function saidFor(errors, { mount, call, act, shown }) {
  const said = [];
  for (const error of errors) {
    api[call] = async () => { throw error; };
    const place = mount();
    await act(place.setup);
    said.push(shown(place.setup));
    place.unmount();
  }
  return said;
}

describe("a failed save says the server's refusal, else the place's own words", () => {
  it("in the Vault's new item", async () => {
    const said = await saidFor([failed(409, "That login is already in the vault."), HIDDEN, OFFLINE], {
      call: "addVaultItem",
      mount: () => bareMount(MercbotVaultItemDialog, { modelValue: "contact" }),
      act: async (setup) => {
        setup.form = { ...setup.form, fullName: "Ada Rossi" };
        await setup.save();
      },
      shown: (setup) => setup.error
    });
    expect(said).toEqual(["That login is already in the vault.", "That couldn't be saved. Try again.", "That couldn't be saved. Try again."]);
  });

  it("in Files' choice of where the home's files are kept", async () => {
    const said = await saidFor([failed(403, "Only the home's owners and admins choose where its files are kept."), HIDDEN], {
      call: "choose",
      mount: () => bareMount(MercbotSettingsFiles),
      act: (setup) => setup.save({ kind: "mercbot" }),
      shown: (setup) => setup.problem
    });
    expect(said).toEqual(["Only the home's owners and admins choose where its files are kept.", "That didn't work. Try again."]);
  });

  it("in reading a contact from a photo", async () => {
    const said = await saidFor([failed(422, "That photo has no contact details in it."), OFFLINE], {
      call: "readVaultPhoto",
      mount: () => bareMount(MercbotVaultPhoto),
      act: (setup) => setup.read(new Blob(["photo"])),
      shown: (setup) => setup.error
    });
    expect(said).toEqual(["That photo has no contact details in it.", "That photo couldn't be read. Type the details in instead."]);
  });

  it("in an app's API credentials", async () => {
    const plugin = { name: "Xero", credentials: { help: "", fields: [{ id: "key", label: "Key" }] } };
    const said = await saidFor([failed(400, "Xero didn't accept that key. Check it and try again."), HIDDEN], {
      call: "enterCredentials",
      mount: () => bareMount(MercbotCredentialsForm, { plugin, account: { id: "4" } }),
      act: (setup) => setup.save(),
      shown: (setup) => setup.problem
    });
    expect(said).toEqual(["Xero didn't accept that key. Check it and try again.", "That didn't work. Check the values and try again."]);
  });

  it("in New home", async () => {
    const said = await saidFor([failed(429, "You've made five homes today. Try again tomorrow."), OFFLINE], {
      call: "createHome",
      mount: () => bareMount(MercbotNewHomeDialog, { open: true }),
      act: async (setup) => {
        // The address follows the name as it's typed (D-295): free, so the home is asked for.
        setup.name = "Beach house";
        await nextTick();
        await setup.createHome();
      },
      shown: (setup) => setup.problem
    });
    expect(said).toEqual(["You've made five homes today. Try again tomorrow.", "That home couldn't be made. Try again."]);
  });

  it("in an app account's pace", async () => {
    const said = await saidFor([failed(403, "Only whoever added this account, or the home's owners and admins, can change its pace."), HIDDEN], {
      call: "choosePace",
      mount: () => bareMount(MercbotRequestPace, { plugin: { name: "Gmail", accounts: [] } }),
      act: (setup) => setup.choose({ id: "7", pace: "normal", canChange: true }, "slow"),
      shown: (setup) => setup.problem
    });
    expect(said).toEqual(["Only whoever added this account, or the home's owners and admins, can change its pace.", "That didn't change."]);
  });

  it("in a bot's additions to its instructions", async () => {
    const said = [];
    for (const error of [failed(422, "Additions can be at most 4,000 characters."), HIDDEN]) {
      api.update = async () => { throw error; };
      const instructions = useBotInstructions({
        bot: () => ({ id: "7" }), tab: ref("chat"), activity: () => null, onSaved: () => {}, onFailure: () => {}
      });
      await instructions.saveAdditions();
      said.push(instructions.additionsProblem.value);
    }
    expect(said).toEqual(["Additions can be at most 4,000 characters.", "That didn't save. Try again."]);
  });

  it("never says a bot's additions the server kept didn't save, when only their read back failed", async () => {
    api.update = async () => ({ bot: { id: "7", name: "Chef" } });
    api.instructions = async () => { throw HIDDEN; };
    const saved = [];
    const failures = [];
    const instructions = useBotInstructions({
      bot: () => ({ id: "7" }), tab: ref("chat"), activity: () => null, onSaved: (bot) => saved.push(bot.id), onFailure: (error) => failures.push(error)
    });
    instructions.editingAdditions.value = true;
    await instructions.saveAdditions();
    expect([instructions.additionsProblem.value, instructions.editingAdditions.value, saved, failures]).toEqual(["", false, ["7"], [HIDDEN]]);
  });
});

describe("a page's Copy text that failed", () => {
  it("hands the shell the server's refusal with its status, so the shell says it", async () => {
    vi.stubGlobal("fetch", async () => ({ ok: false, status: 403, json: async () => ({ error: "You can't open that page." }) }));
    vi.stubGlobal("ClipboardItem", class { constructor(items) { this.items = items; } });
    vi.stubGlobal("navigator", { clipboard: { write: async ([item]) => { await item.items["text/plain"]; } } });
    const failures = [];
    const share = bareMount(MercbotPageShare, { botId: "7", path: "/files/bots/7/plan.md", title: "plan.md", onFailure: (error) => failures.push(error) });
    await share.setup.copyText();
    share.unmount();
    expect(failures.map((error) => [error.status, error.message])).toEqual([[403, "You can't open that page."]]);
  });
});
