import { describe, expect, it, vi } from "vitest";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { promiseSteps } from "./settle.js";

// What an app's Logic tab (AppLogic.vue) changes: the connected apps and AI its scripts may use (D-136), switched one at
// a time, and what its jobs and public forms send by themselves (D-137): Send email switched on with no mailbox chosen
// sends from the home's first mailbox, and the daily limit is sent as a number. A public app's switches are off, and the
// note under them says why each can't change. The app routes are stand-ins keeping what each change sent.
const api = vi.hoisted(() => ({ sent: [], scripts: null, sending: null }));
vi.mock("@jskit-ai/http-web/client/components/SelectField", () => ({ default: { name: "SelectField", render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    scripts: async () => structuredClone(api.scripts),
    sending: async () => structuredClone(api.sending),
    allowConnected: async (slug, allowed) => {
      api.sent.push(["allowConnected", slug, allowed]);
      return { allowed };
    },
    setSending: async (slug, sending) => {
      api.sent.push(["setSending", slug, sending]);
      return { sending };
    }
  }
}));
const { default: AppLogic } = await import("../../src/components/apps/AppLogic.vue");

const CONNECTED = { choices: [{ id: "9", name: "Invoices" }], allowed: ["9"], isPublic: false };
const SENDING = { sending: { notify: false, email: false, account: null, daily: 20 }, today: { notices: 0, emails: 0 }, mailboxes: [{ id: "m1", address: "shop@example.com" }, { id: "m2", address: "news@example.com" }], canManage: true };

async function open({ connected = CONNECTED, canManage = true, sending = SENDING, drive } = {}) {
  api.sent = [];
  api.scripts = { scripts: [], canManage, connected, aiWork: [] };
  api.sending = sending;
  return renderedWithPresses(AppLogic, { slug: "shop" }, { drive: async (setup) => {
    await Promise.all([setup.load(), setup.loadSending()]);
    await drive?.(setup);
  } });
}
const switches = (drawn) => drawn.filter((each) => each.name === "MercbotSwitch").map((each) => [each.props.label, each.props.disabled]);
const note = (html) => /<p class="text-on-surface-variant app-logic__note">\s*([^<]*?)\s*<\/p>/u.exec(html)?.[1];

describe("the connected accounts an app's scripts may use", () => {
  it("switching AI on sends what's allowed with AI added", async () => {
    const { drawn } = await open();
    await pressOf(drawn, "MercbotSwitch", "AI: bots and pictures", "onUpdate:modelValue")(true);
    expect(api.sent).toEqual([["allowConnected", "shop", ["9", "ai"]]]);
  });

  it("switching a connected account off sends what's allowed without it", async () => {
    const { drawn } = await open();
    await pressOf(drawn, "MercbotSwitch", "Invoices", "onUpdate:modelValue")(false);
    expect(api.sent).toEqual([["allowConnected", "shop", []]]);
  });

  it("a public app's switches are off, and its note says why", async () => {
    const { drawn, html } = await open({ connected: { ...CONNECTED, isPublic: true } });
    expect([switches(drawn).slice(0, 2), note(html)]).toEqual([[["Invoices", true], ["AI: bots and pictures", true]], "This app is public, so its scripts can't use connected accounts or AI. Make it internal first."]);
  });

  it("a home with no connected accounts says where to connect them", async () => {
    expect(note((await open({ connected: { ...CONNECTED, choices: [], allowed: [] } })).html)).toBe("No connected accounts in this home yet: connect them in Connect accounts.");
  });

  it("a member's switches are off, and its note says who can change them", async () => {
    const { drawn, html } = await open({ canManage: false });
    expect([switches(drawn).slice(0, 2), note(html)]).toEqual([[["Invoices", true], ["AI: bots and pictures", true]], "Only the home's owners and admins can change these."]);
  });

  it("an owner's note says whom scripts use them as", async () => {
    const { drawn, html } = await open();
    expect([switches(drawn).slice(0, 2), note(html)]).toEqual([[["Invoices", false], ["AI: bots and pictures", false]], "Scripts use them as the person using the app, or the person who turned a job on."]);
  });
});

describe("what an app sends by itself", () => {
  it("Send email switched on with no mailbox chosen sends from the home's first mailbox", async () => {
    const { drawn } = await open();
    await pressOf(drawn, "MercbotSwitch", "Send email", "onUpdate:modelValue")(true);
    expect(api.sent).toEqual([["setSending", "shop", { notify: false, email: true, account: "m1", daily: 20 }]]);
  });

  it("Send email switched on keeps the mailbox already chosen", async () => {
    const { drawn } = await open({ sending: { ...SENDING, sending: { ...SENDING.sending, account: "m2" } } });
    await pressOf(drawn, "MercbotSwitch", "Send email", "onUpdate:modelValue")(true);
    expect(api.sent).toEqual([["setSending", "shop", { notify: false, email: true, account: "m2", daily: 20 }]]);
  });

  it("the daily limit is sent as a number", async () => {
    const { drawn } = await open({ drive: (setup) => {
      setup.sending.sending.notify = true;
    } });
    await pressOf(drawn, "VTextField", "Daily limit, notices and emails each", "onChange")({ target: { value: "12" } });
    await promiseSteps();
    expect(api.sent).toEqual([["setSending", "shop", { notify: true, email: false, account: null, daily: 12 }]]);
  });
});
