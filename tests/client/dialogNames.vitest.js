import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// A dialog is announced by its name: Vuetify's dialog is the element with role="dialog" (and aria-modal), and the
// attributes given to <v-dialog> reach it. Each of Mercbot's own dialogs names it by the title it shows. The dialog
// renders its content in place, as it does once it's open in a browser, on an element as Vuetify's own has it.
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h: render } = await import("vue");
  return {
    VDialog: defineComponent({
      name: "VDialog",
      inheritAttrs: false,
      setup: (_props, { slots, attrs }) => () => render("div", { class: "v-dialog", role: "dialog", "aria-modal": "true", ...attrs }, slots.default?.())
    })
  };
});
vi.mock("../../src/components/mercbot/signInReturn.js", () => ({ signInInThisTab: () => false }));
const { default: MercbotConfirmDialog } = await import("../../src/components/mercbot/MercbotConfirmDialog.vue");
const { default: MercbotConnectExplainer } = await import("../../src/components/mercbot/MercbotConnectExplainer.vue");
const { default: MercbotDialogFrame } = await import("../../src/components/mercbot/MercbotDialogFrame.vue");

async function rendered(component, props) {
  const app = createSSRApp({ render: () => h(component, props, { default: () => "Body" }) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  return (await renderToString(app)).replaceAll("&#39;", "'").replace(/ data-v-[0-9a-f]+/gu, "");
}
/** The dialog element's opening tag. */
const dialogOf = (html) => html.match(/<div class="v-dialog"[^>]*>/u)?.[0] || "";
/** The words of the element whose id the dialog names it by. */
const labelledBy = (html) => {
  const id = /aria-labelledby="([^"]+)"/u.exec(dialogOf(html))?.[1];
  return id ? new RegExp(`id="${id}"[^>]*>([^<]*)<`, "u").exec(html)?.[1] : undefined;
};

describe("Mercbot's dialogs, for a screen reader", () => {
  // Both are the shared dialog frame (docs/ui-style.md, section 6), whose title heads and names them.
  it("names a confirmation by its question", async () => {
    const html = await rendered(MercbotConfirmDialog, { modelValue: true, title: "Delete “Morning news”?", text: "It stops for good." });
    expect(labelledBy(html)).toBe("Delete “Morning news”?");
    expect(html.match(/role="dialog"/gu)).toHaveLength(1);
  });

  it("names Connect an app to Mercbot by its heading", async () => {
    const plugin = { id: "gmail", name: "Gmail", oauth: true, accounts: [], logo: "" };
    const html = await rendered(MercbotConnectExplainer, { modelValue: true, plugin, botName: "Chef" });
    expect(labelledBy(html)).toBe("Connect Gmail to Mercbot");
  });

  it("names the shared dialog frame by its title, once: the frame inside is no second dialog", async () => {
    const html = await rendered(MercbotDialogFrame, { open: true, title: "Rename the room" });
    expect(labelledBy(html)).toBe("Rename the room");
    expect(html.match(/role="dialog"/gu)).toHaveLength(1);
  });
});

// Every <v-dialog> a screen writes is that one dialog: Vuetify's element is the one with role="dialog", so the name goes
// on the <v-dialog> itself (aria-label, or aria-labelledby its title) and nothing inside it is a second dialog, which a
// screen reader would announce in an unnamed one (the Settings window was two). Read from every .vue file's template as
// written, so a screen added later is held to it too.
const APP = fileURLToPath(new URL("../..", import.meta.url));
const OPENING = /<v-dialog\b(?:[^>"']|"[^"]*"|'[^']*')*>/gu;
const vueFiles = (dir) => readdirSync(path.join(APP, dir), { recursive: true })
  .filter((name) => name.endsWith(".vue") && !name.split(path.sep).includes("node_modules"))
  .map((name) => path.join(dir, name));
const lineOf = (source, at) => source.slice(0, at).split("\n").length;

/** Each `file:line` problem of a <v-dialog>: unnamed on itself, or holding an element whose role is dialog. */
function dialogProblems() {
  return [...vueFiles("src"), ...vueFiles("packages")].flatMap((file) => {
    const source = readFileSync(path.join(APP, file), "utf8");
    return [...source.matchAll(OPENING)].flatMap((opening) => {
      const end = source.indexOf("</v-dialog>", opening.index);
      const inside = source.slice(opening.index + opening[0].length, end);
      const nested = [...inside.matchAll(/<[\w-]+\b(?:[^>"']|"[^"]*"|'[^']*')*\brole="dialog"|:role="[^"]*'dialog'/gu)]
        .map((match) => `${file}:${lineOf(source, opening.index + opening[0].length + match.index)} a dialog inside a dialog`);
      const named = /\s:?aria-label(?:ledby)?=/u.test(opening[0]) ? [] : [`${file}:${lineOf(source, opening.index)} unnamed`];
      return [...named, ...nested];
    });
  });
}

describe("every Vuetify dialog on Mercbot's screens", () => {
  it("is named on itself and holds no second dialog", () => {
    expect(dialogProblems()).toEqual([]);
  });
});
