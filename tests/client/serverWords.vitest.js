import { computed, nextTick, ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// A request that failed, said where it failed: a refusal in the server's own sentence; when the server said nothing a
// person can read (a hidden "Internal server error.", a bare status), the place's own words, that it went wrong on
// Mercbot's side and the failure's reference; when no answer came, the place's own words and that Mercbot couldn't be
// reached (D-312). The rule is accountApi.js saidByServer; each place is mounted with its request standing in.
const api = vi.hoisted(() => ({}));
/** A routes module's stand-in: each call is `api`'s of that name, or one that never answers. */
const standIn = vi.hoisted(() => () => new Proxy({}, { get: (_target, name) => api[name] || (() => new Promise(() => {})) }));
vi.mock("../../src/components/mercbot/accountApi.js", async (original) => ({ ...(await original()), accountApi: standIn() }));
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({ ...(await original()), storageApi: standIn() }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({ pluginsApi: standIn(), openSignIn: () => {} }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: standIn() }));
vi.mock("../../src/components/mercbot/homesApi.js", async (original) => ({
  ...(await original()),
  useHomes: () => ({ create: (...args) => api.createHome(...args), current: computed(() => ({ name: "Rossi family" })), manages: computed(() => true), load: async () => [], addressTaken: async () => false })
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
const { saidByServer } = await import("../../src/components/mercbot/accountApi.js");
const { buildHttpError, buildNetworkError } = await import("@jskit-ai/http-runtime/client");

/** An error as JSKIT's HTTP client throws it. */
const failed = (status, message, code = null) => Object.assign(new Error(message), { status, code, params: {} });
const HIDDEN = failed(500, "Internal server error.");
const OFFLINE = Object.assign(new TypeError("Failed to fetch"), { status: 0 });
const THEIR_SIDE = "Something went wrong on Mercbot's side. Try again.";
const UNREACHED = "Couldn't reach Mercbot. Check your connection and try again.";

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
    expect(said).toEqual(["That login is already in the vault.", `That couldn't be saved. ${THEIR_SIDE}`, `That couldn't be saved. ${UNREACHED}`]);
  });

  it("in Files' choice of where the home's files are kept", async () => {
    const said = await saidFor([failed(403, "Only the home's owners and admins choose where its files are kept."), HIDDEN], {
      call: "choose",
      mount: () => bareMount(MercbotSettingsFiles),
      act: (setup) => setup.save({ kind: "mercbot" }),
      shown: (setup) => setup.problem
    });
    expect(said).toEqual(["Only the home's owners and admins choose where its files are kept.", `That didn't work. ${THEIR_SIDE}`]);
  });

  it("in reading a contact from a photo", async () => {
    const said = await saidFor([failed(422, "That photo has no contact details in it."), OFFLINE], {
      call: "readVaultPhoto",
      mount: () => bareMount(MercbotVaultPhoto),
      act: (setup) => setup.read(new Blob(["photo"])),
      shown: (setup) => setup.error
    });
    expect(said).toEqual(["That photo has no contact details in it.", `That photo couldn't be read. Type the details in instead. ${UNREACHED}`]);
  });

  it("in an app's API credentials", async () => {
    const plugin = { name: "Xero", credentials: { help: "", fields: [{ id: "key", label: "Key" }] } };
    const said = await saidFor([failed(400, "Xero didn't accept that key. Check it and try again."), HIDDEN], {
      call: "enterCredentials",
      mount: () => bareMount(MercbotCredentialsForm, { plugin, account: { id: "4" } }),
      act: (setup) => setup.save(),
      shown: (setup) => setup.problem
    });
    expect(said).toEqual(["Xero didn't accept that key. Check it and try again.", `That didn't work. ${THEIR_SIDE}`]);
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
    expect(said).toEqual(["You've made five homes today. Try again tomorrow.", `That home couldn't be made. ${UNREACHED}`]);
  });

  it("in an app account's pace", async () => {
    const said = await saidFor([failed(403, "Only whoever added this account, or the home's owners and admins, can change its pace."), HIDDEN], {
      call: "choosePace",
      mount: () => bareMount(MercbotRequestPace, { plugin: { name: "Gmail", accounts: [] } }),
      act: (setup) => setup.choose({ id: "7", pace: "normal", canChange: true }, "slow"),
      shown: (setup) => setup.problem
    });
    expect(said).toEqual(["Only whoever added this account, or the home's owners and admins, can change its pace.", `That didn't change. ${THEIR_SIDE}`]);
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
    expect(said).toEqual(["Additions can be at most 4,000 characters.", `That didn't save. ${THEIR_SIDE}`]);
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

describe("the shared rule's words for a failed request", () => {
  const FALLBACK = "Couldn't save the note. Try again.";
  /** A failure as JSKIT's client builds it from the server's answer. */
  const answered = (status, body) => buildHttpError({ status }, body);
  /** The server's answer to a failure nobody planned for: hidden words, and the reference its log line names. */
  const unexpected = (details) => answered(500, { error: "Internal server error.", code: "internal_server_error", params: {}, ...(details ? { details } : {}) });

  it("shows a server's own refusal as it is", () => {
    expect(saidByServer(answered(409, { error: "That name is taken. Choose another.", code: "apps_name_taken" }), FALLBACK)).toBe("That name is taken. Choose another.");
  });

  it("shows a server's own words for a failure on its side with the reference after them", () => {
    const failure = answered(503, { error: "The computer didn't start.", code: "computer_open_failed", details: { ref: "Q9WE" } });
    expect(saidByServer(failure, FALLBACK)).toBe("The computer didn't start. If it keeps happening, mention Ref Q9WE.");
  });

  it("says what didn't happen, that it went wrong on Mercbot's side, and the reference, for an unexpected failure", () => {
    expect(saidByServer(unexpected({ ref: "A7K2" }), FALLBACK))
      .toBe("Couldn't save the note. Something went wrong on Mercbot's side. Try again, and if it keeps happening, mention Ref A7K2.");
  });

  it("names the reference of a JSON:API answer, which JSKIT's client keeps in its params", () => {
    const failure = answered(500, { errors: [{ status: "500", code: "internal_server_error", title: "Internal server error.", meta: { params: { ref: "B3MX" } } }] });
    expect(saidByServer(failure, FALLBACK)).toBe("Couldn't save the note. Something went wrong on Mercbot's side. Try again, and if it keeps happening, mention Ref B3MX.");
  });

  it("names no reference for an unexpected failure whose answer has none", () => {
    expect(saidByServer(unexpected(null), FALLBACK)).toBe("Couldn't save the note. Something went wrong on Mercbot's side. Try again.");
  });

  it("says Mercbot couldn't be reached when no answer came", () => {
    expect(saidByServer(buildNetworkError(new TypeError("Failed to fetch")), FALLBACK))
      .toBe("Couldn't save the note. Couldn't reach Mercbot. Check your connection and try again.");
  });

  it("never shows \"Internal server error.\", whatever code the hidden failure keeps", () => {
    const failures = [unexpected({ ref: "A7K2" }), unexpected(null), answered(500, { error: "Internal server error.", code: "ER_DUP_ENTRY", params: {} })];
    expect(failures.filter((failure) => saidByServer(failure, FALLBACK).includes("Internal server error"))).toEqual([]);
  });

  it("says try again once, in place of the fallback's own advice to", () => {
    const fallbacks = ["That didn't work. Please try again.", "The prices couldn't be read. Check your connection, then try again.", "Try again in a moment."];
    expect(fallbacks.map((fallback) => saidByServer(unexpected({ ref: "A7K2" }), fallback))).toEqual([
      "That didn't work. Something went wrong on Mercbot's side. Try again, and if it keeps happening, mention Ref A7K2.",
      "The prices couldn't be read. Something went wrong on Mercbot's side. Try again, and if it keeps happening, mention Ref A7K2.",
      "Something went wrong on Mercbot's side. Try again, and if it keeps happening, mention Ref A7K2."
    ]);
  });

  it("keeps a fallback's advice that says what to try again", () => {
    expect(saidByServer(unexpected(null), "The recording didn't save. Try teaching it again."))
      .toBe("The recording didn't save. Try teaching it again. Something went wrong on Mercbot's side. Try again.");
  });

  it("keeps a fallback's advice that says where to try again", () => {
    expect(saidByServer(unexpected(null), "Your archived chats didn't load. Open Archived chats again to try again."))
      .toBe("Your archived chats didn't load. Open Archived chats again to try again. Something went wrong on Mercbot's side. Try again.");
  });

  it("keeps words already put through it for the same failure as they are, never with its sentence twice", () => {
    const failures = [unexpected({ ref: "A7K2" }), unexpected(null), buildNetworkError(new TypeError("Failed to fetch"))];
    expect(failures.map((failure) => saidByServer(failure, saidByServer(failure, FALLBACK)))).toEqual(failures.map((failure) => saidByServer(failure, FALLBACK)));
  });

  it("keeps an empty fallback empty, for a caller that asks for the server's own words or nothing", () => {
    expect([unexpected({ ref: "A7K2" }), buildNetworkError(new TypeError("Failed to fetch"))].map((failure) => saidByServer(failure, ""))).toEqual(["", ""]);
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
