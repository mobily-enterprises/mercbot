import { describe, expect, it, vi } from "vitest";
import { buttonNamed, rendered, textOf, wordsIn } from "./ssrRendered.js";

// What the file browser says of a home whose files are in Google Drive that needs signing in again (D-80): to whoever
// can sign it in again, Sign in again, which opens Connect apps on Google Drive where they are; to everyone else, to ask
// whoever connected it. Sign in again is a link (Vuetify draws a button with `to` as one). Who can is read from the
// storage (fileBrowserSignIn.vitest.js proves that read and its latest answer); here the browser is drawn with each
// answer (`signIn`, as that read sets it). The folder route is a stand-in refusing as driveStorage.js does.
vi.mock("vue-router", () => ({ useRoute: () => ({ query: { tab: "files" } }), useRouter: () => ({ replace() {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/error", () => ({ useShellWebErrorRuntime: () => ({ report() {} }) }));
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({
  ...(await original()),
  filesApi: {
    places: async () => ({ places: [{ kind: "home" }] }),
    list: async () => {
      throw Object.assign(new Error(SIGN_IN), { status: 409, code: "files_storage_sign_in_again" });
    }
  }
}));
const { default: FileBrowser } = await import("../../src/components/files/FileBrowser.vue");

const SIGN_IN = "This home's files are in Google Drive, which needs signing in again.";

/** The browser's HTML and state once its folder was refused and who can sign in again is `signIn`. */
async function refused(signIn) {
  return rendered(FileBrowser, {}, async (setup) => {
    await vi.waitFor(() => expect(setup.failure).toBeTruthy());
    setup.signIn = signIn;
  }, { clientWidth: 1280 });
}
/** The words of the browser's problem alert (a tonal error v-alert), read to its own closing tag. */
function alertWords(html) {
  const start = html.lastIndexOf("<div", html.indexOf("mb-files__problem"));
  if (start < 0 || html.indexOf("mb-files__problem") < 0) return "";
  let depth = 0;
  for (const tag of html.slice(start).matchAll(/<\/?div\b[^>]*>/gu)) {
    depth += tag[0].startsWith("</") ? -1 : 1;
    if (!depth) return textOf(html.slice(start, start + tag.index + tag[0].length));
  }
  return "";
}

describe("a home's Google Drive that needs signing in again", () => {
  it("tells whoever can't sign it in again to ask whoever connected it, with no button", async () => {
    const { html } = await refused("ask");
    expect([alertWords(html), wordsIn(html, /class="[^"]*mb-files__sign-in/u), buttonNamed(html, "Try again")])
      .toEqual([`${SIGN_IN} Ask whoever connected it to sign in again in Connect accounts.`, [], null]);
  });

  it("offers whoever can sign it in again Sign in again, opening Connect accounts on Google Drive where they are", async () => {
    const { html, setup } = await refused("can");
    expect([wordsIn(html, /<a [^>]*class="[^"]*mb-files__sign-in/u), buttonNamed(html, "Try again"), setup.signInLink])
      .toEqual([["Sign in again"], null, { path: "/", query: { tab: "files", connect: "google-drive" } }]);
  });
});
