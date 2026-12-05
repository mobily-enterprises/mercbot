import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { rendered } from "./ssrRendered.js";

// A bot's secure form, opened from its card in the timeline: Sign in (or Send code) and Close each answer that card, so the bot carries
// on, or hears no. The app cards read the apps' routes as they show; none is in this chat.
vi.mock("../../src/components/apps/MercbotViewCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotAppDraftCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotFieldRemovalCard.vue", () => ({ default: { render: () => null } }));
// The form's dialog renders its content in place, as it does once it's open in a browser (on the server Vuetify's
// overlays render nothing).
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
const { default: MercbotTimeline } = await import("../../src/components/mercbot/MercbotTimeline.vue");
const { default: MercbotSecureForm } = await import("../../src/components/mercbot/MercbotSecureForm.vue");

const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#FD690F", shape: "cloud", archived: false, waitingTask: null };
const CHAT = { id: "9", kind: "private", title: null, directBotId: "7", people: [{ userId: "1", name: "Anna Rossi" }], bots: [CHEF] };
const FORM = {
  id: "41",
  kind: "secure_form",
  role: "bot",
  authorUserId: null,
  authorBotId: "7",
  body: { site: "ikea.com", form: "login", status: "pending" },
  createdAt: "2026-11-22T10:00:00.000Z"
};

/** The timeline with the card's form open, the form's setup run through `steps`: the answers the timeline emitted. */
async function answersAfter(steps, { manages = true } = {}) {
  const answers = [];
  const app = createSSRApp({
    render: () => h(MercbotTimeline, { chat: CHAT, me: "1", manages, messages: [FORM], onSecureForm: (answer) => answers.push(answer) })
  });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.mixin({
    async serverPrefetch() {
      if (this.$.type === MercbotTimeline) this.$.setupState.secureForm = FORM;
      if (this.$.type === MercbotSecureForm) await steps(this.$.setupState);
    }
  });
  await renderToString(app);
  return answers;
}

describe("a secure form", () => {
  it("answers its card with what was typed on Sign in", async () => {
    const answers = await answersAfter((form) => {
      form.username = " anna@rossi.it ";
      form.password = "hunter2";
      form.submit();
    });
    expect(answers).toEqual([{ message: FORM, answer: { action: "submit", username: "anna@rossi.it", password: "hunter2", save: true } }]);
  });

  it("never asks to save the login for someone who doesn't change the home's Vault (D-263)", async () => {
    const answers = await answersAfter((form) => {
      form.username = "anna@rossi.it";
      form.password = "hunter2";
      form.submit();
    }, { manages: false });
    expect(answers).toEqual([{ message: FORM, answer: { action: "submit", username: "anna@rossi.it", password: "hunter2", save: false } }]);
    const { text } = await rendered(MercbotSecureForm, { modelValue: true, site: "ikea.com", homeName: "Rossi family" });
    expect(text).not.toContain("Save securely");
    expect((await rendered(MercbotSecureForm, { modelValue: true, site: "ikea.com", homeName: "Rossi family", canSave: true })).text).toContain("Save securely to Rossi family's vault");
  });

  it("answers its card with no on Close, so the bot isn't left waiting", async () => {
    const answers = await answersAfter((form) => form.close());
    expect(answers).toEqual([{ message: FORM, answer: { action: "close" } }]);
  });
});

describe("a secure form's buttons", () => {
  /** The form's buttons' words, in order, rendered open for `form`. */
  async function buttonWords(form) {
    const { html } = await rendered(MercbotSecureForm, { modelValue: true, site: "ikea.com", form, homeName: "Rossi family" });
    return [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/gu)].map(([, inside]) => inside.replace(/<[^>]*>/gu, "").trim()).filter(Boolean);
  }

  it("names what the main one does: Sign in on a sign-in form, Send code on a code's", async () => {
    expect(await buttonWords("login")).toEqual(["Close", "Sign in"]);
    expect(await buttonWords("code")).toEqual(["Close", "Send code"]);
  });
});
