import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Settings → Mercbot account's Link (D-31): the hub's approval page opens in a new tab, which starts blank and so shares
// this copy's origin until it leaves. The hub is another Mercbot, run by someone else: the tab goes only to a web page's
// address it names, and is cut off from this tab first, so neither the hub's page nor an address it names (javascript:,
// data:) can reach back into this copy. The link route is a stand-in answering with the address set here.
const hub = vi.hoisted(() => ({ approveUrl: "" }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  bridgeApi: {
    status: async () => ({ linked: false, pending: false, hubUrl: "https://hub.example" }),
    link: async () => ({ approveUrl: hub.approveUrl, code: "K7Q2" }),
    check: async () => ({ linked: false, pending: true, hubUrl: "https://hub.example" })
  }
}));
const { default: MercbotSettingsLink } = await import("../../src/components/mercbot/MercbotSettingsLink.vue");

/** A new tab as window.open gives it: blank, its opener this tab. */
function blankTab() {
  return { opener: "this copy's tab", closed: false, location: { href: "" }, close() { this.closed = true; } };
}

/** Link pressed with the hub answering `approveUrl`: the tab it opened, and what the screen says. */
async function linkWith(approveUrl) {
  hub.approveUrl = approveUrl;
  const tab = blankTab();
  vi.stubGlobal("window", { open: () => tab });
  const page = bareMount(MercbotSettingsLink);
  await page.setup.link();
  const shown = { href: tab.location.href, opener: tab.opener, closed: tab.closed, problem: page.setup.problem, code: page.setup.code };
  page.unmount();
  return shown;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the hub's approval page", () => {
  it("opens in a tab cut off from this one", async () => {
    vi.useFakeTimers();
    expect(await linkWith("https://hub.example/link/approve?id=41")).toEqual({
      href: "https://hub.example/link/approve?id=41",
      opener: null,
      closed: false,
      problem: "",
      code: "K7Q2"
    });
  });

  it("is never an address that isn't a web page: the tab closes and the person is told", async () => {
    vi.useFakeTimers();
    const refused = {
      href: "",
      opener: "this copy's tab",
      closed: true,
      problem: "The Mercbot to link to sent an address that isn't a web page, so it wasn't opened.",
      code: ""
    };
    expect(await linkWith("javascript:opener.document.title='taken'")).toEqual(refused);
    expect(await linkWith("data:text/html,<script>opener.location='https://evil.example'</script>")).toEqual(refused);
  });
});
