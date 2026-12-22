import { afterEach, describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// A button's open, copy and share (D-334) happen on the person's device, from the effects the server hands back: an
// address opens (a web page in a new tab, a call, mail, message or map in the device's own app), words go on the
// clipboard, and a share opens the device's share sheet, or copies where it has none. The browser's document and
// navigator are stand-ins recording what they were asked. A phone number, email address or web address shows as a link
// wherever a field or a list's line shows it.
const { deviceStep } = await import("../../src/components/apps/appOpenCopyShare.js");
const { createScreenRuntime } = await import("../../src/components/apps/appRuntime.js");
const { APP_SCREEN_KEY } = await import("../../src/components/apps/screenKeys.js");
const { default: AppField } = await import("../../src/components/apps/AppField.vue");
const { default: AppList } = await import("../../src/components/apps/AppList.vue");

/** A browser whose links and navigator record what they're asked; `share` and `clipboard` as the test says. */
function device({ share, writeText = async () => {} } = {}) {
  const asked = [];
  vi.stubGlobal("document", { createElement: () => ({ click() { asked.push(["open", this.href, this.target ?? null, this.rel ?? null]); } }) });
  vi.stubGlobal("navigator", {
    clipboard: { writeText: async (words) => { asked.push(["copy", words]); return writeText(words); } },
    ...(share ? { share: async (data) => { asked.push(["share", data]); return share(data); } } : {})
  });
  return asked;
}
afterEach(() => vi.unstubAllGlobals());

describe("a button's open", () => {
  it("opens a web page in a new tab", async () => {
    const asked = device();
    expect(await deviceStep({ open: "https://example.com/menu" })).toBe(null);
    expect(asked).toEqual([["open", "https://example.com/menu", "_blank", "noopener noreferrer"]]);
  });

  it("opens a call, a mail, a message and a map in the device's own app", async () => {
    const asked = device();
    for (const open of ["tel:+61400111222", "mailto:pat@example.com", "sms:+61400111222", "geo:-31.95,115.86"]) await deviceStep({ open });
    expect(asked).toEqual(["tel:+61400111222", "mailto:pat@example.com", "sms:+61400111222", "geo:-31.95,115.86"].map((address) => ["open", address, null, null]));
  });

  it("opens no address of another kind, and says so", async () => {
    const asked = device();
    expect(await deviceStep({ open: "javascript:alert(1)" })).toEqual({ words: "This address can't be opened.", colour: "error" });
    expect(asked).toEqual([]);
  });
});

describe("a button's copy", () => {
  it("puts its words on the clipboard and says Copied", async () => {
    const asked = device();
    expect(await deviceStep({ copy: "1 Main St" })).toEqual({ words: "Copied" });
    expect(asked).toEqual([["copy", "1 Main St"]]);
  });

  it("says so when the browser won't copy", async () => {
    device({ writeText: async () => { throw new Error("NotAllowedError"); } });
    expect(await deviceStep({ copy: "1 Main St" })).toEqual({ words: "This browser didn't let the words be copied.", colour: "error" });
  });
});

describe("a button's share", () => {
  it("opens the device's share sheet with its words and address", async () => {
    const asked = device({ share: async () => {} });
    expect(await deviceStep({ share: { text: "Our menu", url: "https://example.com/menu" } })).toBe(null);
    expect(asked).toEqual([["share", { text: "Our menu", url: "https://example.com/menu" }]]);
  });

  it("does nothing more when the person closes the share sheet", async () => {
    const asked = device({ share: async () => { throw Object.assign(new Error("cancelled"), { name: "AbortError" }); } });
    expect(await deviceStep({ share: { text: "Our menu" } })).toBe(null);
    expect(asked).toEqual([["share", { text: "Our menu" }]]);
  });

  it("copies its words and address where the device can't share", async () => {
    const asked = device();
    expect(await deviceStep({ share: { text: "Our menu", url: "https://example.com/menu" } })).toEqual({ words: "Copied to share" });
    expect(asked).toEqual([["copy", "Our menu https://example.com/menu"]]);
  });
});

// A record's phone number, email address and web address, as a field shows them and as a list's lines show them.
const contacts = {
  id: "t1",
  key: "contacts",
  label: "Contacts",
  fields: [
    { key: "name", label: "Name", type: "text", options: {} },
    { key: "phone", label: "Phone", type: "phone", options: {} },
    { key: "email", label: "Email", type: "email", options: {} },
    { key: "site", label: "Website", type: "url", options: {} },
    { key: "note", label: "Note", type: "text" }
  ]
};
const PAT = { id: "1", name: "Pat", phone: "+61 400 111 222", email: "pat@example.com", site: "https://pat.example.com", note: "https://not.a.link" };
async function runningScreen(records) {
  const runtime = createScreenRuntime({
    slug: "contacts", version: "live", tables: [contacts], screenKey: "list", params: {}, onEffects: () => {}, onError: () => {},
    screen: { data: { all: { from: "contacts" }, person: { record: "contacts", id: "1" } }, content: [] },
    api: {
      query: async (_slug, { query }) => (query === "person" ? { record: records[0] } : { records, total: records.length, page: { size: 100, pages: 1 } })
    }
  });
  await runtime.loadAll();
  return runtime;
}
const links = (html) => [...html.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/gu)].map(([, href, words]) => [href, words]);

describe("a phone number, email address and web address on a screen", () => {
  const fieldHtml = async (runtime, value) => (await rendered(AppField, { node: { type: "field", label: "Shown", value } }, undefined, { provide: { [APP_SCREEN_KEY]: runtime } })).html;

  it("is a link in a field", async () => {
    const runtime = await runningScreen([PAT]);
    const shown = [];
    for (const key of ["phone", "email", "site", "note", "name"]) shown.push(...links(await fieldHtml(runtime, `=data.person.${key}`)));
    expect(shown).toEqual([["tel:+61400111222", "+61 400 111 222"], ["mailto:pat@example.com", "pat@example.com"], ["https://pat.example.com", "https://pat.example.com"]]);
  });

  it("is plain words in a field when it makes no address", async () => {
    const runtime = await runningScreen([{ ...PAT, phone: "ask at desk", site: "javascript:alert(1)" }]);
    expect([...links(await fieldHtml(runtime, "=data.person.phone")), ...links(await fieldHtml(runtime, "=data.person.site"))]).toEqual([]);
  });

  it("is a link in a list's lines, its tap its own", async () => {
    const runtime = await runningScreen([PAT]);
    const node = { type: "list", rows: "=data.all", title: "=row.name", overline: "=row.email", supporting: "=row.phone", trailing: { text: "=row.site" } };
    const { html } = await rendered(AppList, { node, path: "content/0" }, undefined, { clientWidth: 1000, clientHeight: 800, provide: { [APP_SCREEN_KEY]: runtime } });
    expect(links(html)).toEqual([["mailto:pat@example.com", "pat@example.com"], ["tel:+61400111222", "+61 400 111 222"]]);
  });
});
