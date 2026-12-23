import { h, provide, shallowRef } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { nextTurn } from "./settle.js";
import { CONNECT_LINE_KEY } from "../../src/components/mercbot/connectLine.js";

// The bot's connect card's one account line (MercbotConnectLine.vue, D-322), mounted as a page mounts it: once the app
// it names is found in the catalogue and is connectable by signing in, the card holds its Add account step, whose
// Cancel is the card's Not now and whose add goes to the page's line with the app; the busy and the problem it shows are
// only the card's the line is working on. An app coming soon, one an owner enters keys for, a name the catalogue hasn't
// and a catalogue that didn't load keep Not now and Connect. The catalogue is a stand-in.
const catalogue = vi.hoisted(() => ({ list: null }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({ pluginsApi: { list: () => catalogue.list() } }));
vi.mock("../../src/components/mercbot/signInReturn.js", () => ({ signInInThisTab: () => false, listenForSignIns: () => () => {} }));
const { default: MercbotConnectLine } = await import("../../src/components/mercbot/MercbotConnectLine.vue");

const GMAIL = { id: "gmail", name: "Gmail", installed: false, accounts: [], oauth: { provider: "google" } };
const CARD = { id: 12, kind: "connect", body: { app: "Gmail", button: "Connect" } };
const listed = (...plugins) => async () => ({ plugins, managesHome: true });

beforeEach(() => {
  catalogue.list = listed(GMAIL);
});

/** The page's line (`cardId`: the card it works on), each add noted in `added`. */
function pageLine({ cardId = "12", busy = false, problem = "" } = {}) {
  const added = [];
  return { added, line: { on: shallowRef(true), cardId: shallowRef(cardId), busy: shallowRef(busy), problem: shallowRef(problem), add: async (...args) => added.push(args) } };
}

/**
 * The app the line on CARD chose, mounted as a page mounts it, once its catalogue read settled; then what it draws for
 * that choice (a page rendered on the server runs no onMounted, so the drawing is given the mounted line's choice), with
 * what it says to the card in `said`.
 */
async function mounted(options) {
  const { added, line } = pageLine(options);
  let component = null;
  const page = bareMount({
    setup() {
      provide(CONNECT_LINE_KEY, line);
      return () => h(MercbotConnectLine, { card: CARD, ref: (found) => { if (found) component = found.$; } });
    }
  });
  await nextTurn();
  const chosen = component.setupState.plugin;
  page.unmount();
  const said = [];
  const { drawn, text } = await renderedWithPresses(
    MercbotConnectLine,
    { card: CARD, homeName: "Smiths", onConnect: () => said.push("connect"), onDecline: () => said.push("decline") },
    { provide: { [CONNECT_LINE_KEY]: line }, drive: (setup) => { setup.plugin = chosen; } }
  );
  const step = drawn.find((each) => each.name === "MercbotAddAccount");
  return { chosen, step, drawn, text, said, added };
}

describe("the connect card's account line", () => {
  it("holds the app's Add account step once the catalogue has it, with Not now as its way out", async () => {
    const { chosen, step } = await mounted();
    expect([chosen, step?.props.plugin, step?.props.homeName, step?.props.cancelLabel]).toEqual([GMAIL, GMAIL, "Smiths", "Not now"]);
  });

  it("adds the account through the page's line, with the app", async () => {
    const { drawn, added } = await mounted();
    await pressOf(drawn, "MercbotAddAccount", undefined, "onAdd")({ label: "Work" });
    expect(added).toEqual([[CARD, { plugin: GMAIL, label: "Work" }]]);
  });

  it("turns the card down when its step is cancelled", async () => {
    const { drawn, said } = await mounted();
    pressOf(drawn, "MercbotAddAccount", undefined, "onCancel")();
    expect(said).toEqual(["decline"]);
  });

  it("shows the line's busy and problem when the line is working on this card", async () => {
    const { step } = await mounted({ cardId: "12", busy: true, problem: "That address isn't Gmail's." });
    expect([step.props.busy, step.props.problem]).toEqual([true, "That address isn't Gmail's."]);
  });

  it("shows neither when the line is working on another card", async () => {
    const { step } = await mounted({ cardId: "13", busy: true, problem: "That address isn't Gmail's." });
    expect([step.props.busy, step.props.problem]).toEqual([false, ""]);
  });
});

describe("a connect card the line can't hold", () => {
  it.each([
    ["an app coming soon", () => listed({ ...GMAIL, soon: true })],
    ["an app an owner enters keys for", () => listed({ ...GMAIL, credentials: { what: "API key" } })],
    ["a name the catalogue hasn't", () => listed({ ...GMAIL, name: "Outlook" })],
    ["a catalogue that didn't load", () => async () => { throw Object.assign(new Error("Failed to fetch"), { status: 0 }); }]
  ])("keeps Not now and Connect for %s, each saying so to the card", async (_what, list) => {
    catalogue.list = list();
    const { step, drawn, text, said } = await mounted();
    pressOf(drawn, "MercbotPill", "Not now")();
    pressOf(drawn, "MercbotPill", "Connect")();
    expect([step, text, said]).toEqual([undefined, "Not now Connect", ["decline", "connect"]]);
  });
});
