import { describe, expect, it, vi } from "vitest";
import { attributes, elements, rendered } from "./ssrRendered.js";

// Parts of Settings as a screen reader finds them: Import from a CSV file (MercbotVaultImport.vue) is one dialog, Vuetify's
// own, named by its title, with no second dialog inside it; and while Spending's This month (MercbotSettingsUsage.vue)
// and Internet today (MercbotInternetToday.vue) load, each loading part is a status named by what it loads, as a name on
// a part with no role is never read. The file's reading and the reads are stand-ins; the dialog shows in place.
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
// Reads that never answer: each part stays loading.
const held = () => new Promise(() => {});
vi.mock("../../src/components/mercbot/accountApi.js", async (importOriginal) => ({ ...(await importOriginal()), accountApi: { usage: held } }));
vi.mock("../../src/components/mercbot/filesApi.js", async (importOriginal) => ({ ...(await importOriginal()), internetApi: { today: held } }));
vi.mock("../../src/components/mercbot/MercbotSpendingReport.vue", () => ({ default: { render: () => null } }));
const { default: MercbotVaultImport } = await import("../../src/components/mercbot/MercbotVaultImport.vue");
const { default: MercbotSettingsUsage } = await import("../../src/components/mercbot/MercbotSettingsUsage.vue");
const { default: MercbotInternetToday } = await import("../../src/components/mercbot/MercbotInternetToday.vue");

describe("Import from a CSV file", () => {
  it("is one dialog, named by its title", async () => {
    const { html } = await rendered(MercbotVaultImport, { modelValue: true });
    const [frame] = elements(html, /class="v-dialog"/u);
    const title = [...html.matchAll(/<h2\b([^>]*)>([^<]*)<\/h2>/gu)].map(([, opening, words]) => [attributes(opening).id, words.trim()]);
    const named = frame["aria-labelledby"] ? title.find(([id]) => id === frame["aria-labelledby"])?.[1] : undefined;
    expect([elements(html, /role="dialog"/u).length, named]).toEqual([0, "Import from a CSV file"]);
  });
});

/** Each part of `component`'s render still loading, its read started: [its role, its name]. */
async function loading(component) {
  const { html } = await rendered(component, {}, (setup) => { setup.load(); });
  return elements(html, /aria-busy="true"/u).map((busy) => [busy.role, busy["aria-label"]]);
}

describe("a Spending part still loading", () => {
  it("is, for This month, a status named Loading this month's use (Internet today's beside it)", async () => {
    expect(await loading(MercbotSettingsUsage)).toEqual([["status", "Loading this month's use"], ["status", "Loading today's internet use"]]);
  });

  it("is, for Internet today, a status named Loading today's internet use", async () => {
    expect(await loading(MercbotInternetToday)).toEqual([["status", "Loading today's internet use"]]);
  });
});
