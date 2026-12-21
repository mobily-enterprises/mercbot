import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { buttonNamed, rendered, wordsIn } from "./ssrRendered.js";

// Settings → Files' ways out when the home's files can't simply move (D-26, D-80): a save refused because the files
// can't be read where they are offers Switch without the files, which sends the same choice without them; Choose again
// makes a new folder in the same Google Drive, without the files when Mercbot's folder was deleted and moving them when
// it's in the bin; a move that failed says where it stopped and that the files are where they were; and a move that ended
// says in the snackbar where they're kept; and a Google Drive that needs signing in again says how long what hadn't
// reached it waits (D-317). The storage route is a stand-in noting each choice; the page is an owner's.
const server = vi.hoisted(() => ({ chosen: [], choose: null, reads: [] }));
vi.mock("../../src/components/mercbot/filesApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  storageApi: {
    get: async () => server.reads.shift(),
    choose: async (chosen) => {
      server.chosen.push(chosen);
      return server.choose(chosen);
    }
  }
}));
vi.mock("../../src/components/mercbot/homesApi.js", () => ({ useHomes: () => ({ current: ref({ name: "Rossi family" }), manages: ref(true), load: async () => {} }) }));
const { default: MercbotSettingsFiles } = await import("../../src/components/mercbot/MercbotSettingsFiles.vue");

const MERCBOT = { kind: "mercbot", label: "Mercbot" };
const NEXTCLOUD = { kind: "webdav", label: "Nextcloud" };
const ON_MERCBOT = { kind: "mercbot", driveAccounts: [], move: null, webdav: true };
const UNREADABLE = Object.assign(new Error("Some of this home's files can't be read where they are now."), { status: 409, code: "files_storage_source_unreadable" });
const NEW_PLACE = { kind: "webdav", url: "https://cloud.example.com/dav/", user: "pat", password: "not-a-real-password", vendor: "nextcloud" };
const inDrive = (folderState) => ({
  kind: "drive", accountId: "4", account: "pat@example.com", folder: "Mercbot", folderState, signedIn: true, gone: false,
  space: null, driveAccounts: [{ id: "4", label: "pat@example.com" }], move: null, webdav: true
});

beforeEach(() => {
  server.chosen = [];
  server.reads = [];
  server.choose = async (chosen) => ({ ...ON_MERCBOT, ...chosen });
});
afterEach(() => vi.useRealTimers());

/** The page showing `storage`, after `drive`, as an owner sees it. */
const page = (storage, drive = () => {}) => rendered(MercbotSettingsFiles, {}, async (setup) => {
  setup.show(storage);
  await drive(setup);
});

/** The home's own storage chosen in place of Mercbot's, and saved. */
const chooseOwnStorage = async (setup) => {
  setup.kind = "webdav";
  setup.url = NEW_PLACE.url;
  setup.user = NEW_PLACE.user;
  setup.password = NEW_PLACE.password;
  setup.vendor = NEW_PLACE.vendor;
  await setup.save();
};

describe("a save refused because the files can't be read where they are", () => {
  it("says the server's words and offers Switch without the files", async () => {
    server.choose = async () => { throw UNREADABLE; };
    const { html } = await page(ON_MERCBOT, chooseOwnStorage);
    expect(wordsIn(html, /class="mb-files-set__problem"/u)).toEqual(["Some of this home's files can't be read where they are now. Switch without the files"]);
    expect(buttonNamed(html, "Switch without the files")).not.toBeNull();
  });

  it("Switch without the files sends the same choice, without the files", async () => {
    server.choose = async () => { throw UNREADABLE; };
    await page(ON_MERCBOT, async (setup) => {
      await chooseOwnStorage(setup);
      server.choose = async (chosen) => ({ ...ON_MERCBOT, ...chosen });
      await setup.save(setup.withoutFiles);
    });
    expect(server.chosen).toEqual([NEW_PLACE, { ...NEW_PLACE, withoutFiles: true }]);
  });

  it("another refusal offers nothing to switch without", async () => {
    server.choose = async () => { throw Object.assign(new Error("That address didn't answer."), { status: 422, code: "files_storage_unreachable" }); };
    const { html } = await page(ON_MERCBOT, chooseOwnStorage);
    expect([wordsIn(html, /class="mb-files-set__problem"/u), buttonNamed(html, "Switch without the files")]).toEqual([["That address didn't answer."], null]);
  });
});

describe("Choose again in Settings → Files", () => {
  it("for Mercbot's folder deleted from the Drive makes a new one there, without the files", async () => {
    await page(inDrive("missing"), (setup) => setup.chooseAgain());
    expect(server.chosen).toEqual([{ kind: "drive", accountId: "4", withoutFiles: true }]);
  });

  it("for Mercbot's folder in the Drive's bin makes a new one there and moves the files to it", async () => {
    await page(inDrive("bin"), (setup) => setup.chooseAgain());
    expect(server.chosen).toEqual([{ kind: "drive", accountId: "4" }]);
  });
});

describe("a Google Drive that needs signing in again", () => {
  it("says the changes that hadn't reached it are kept for 24 hours after it signed out, then lost", async () => {
    const { html } = await page({ ...inDrive("here"), signedIn: false, canSignIn: true });
    expect(wordsIn(html, /class="mb-files-set__signed-out"/u)).toEqual([
      "Google Drive (pat@example.com) needs signing in again. The files are safe there; the bots can't use them until then. "
        + "Changes the bots made that hadn't reached Drive yet are kept for 24 hours after it signed out, then lost. Sign in again"
    ]);
  });
});

describe("a move of the home's files that failed", () => {
  it("says where it stopped and why, and that the files are kept where they were", async () => {
    const failed = { ...ON_MERCBOT, move: { status: "failed", from: MERCBOT, to: NEXTCLOUD, error: "Nextcloud refused the password." } };
    const { html } = await page(failed);
    expect(wordsIn(html, /class="mb-files-set__drive-notice"[^>]*role="alert"/u)).toEqual([
      "The move to Nextcloud stopped: Nextcloud refused the password. This home's files are still kept on Mercbot, as they were."
    ]);
  });
});

describe("a move of the home's files that ends while Settings → Files is open", () => {
  const RUNNING = { ...ON_MERCBOT, move: { status: "running", from: MERCBOT, to: NEXTCLOUD, done: 1, total: 4 } };

  /** What the page says once the move it shows, still running, is read as `ended`. */
  async function saidAtEnd(ended) {
    vi.useFakeTimers();
    server.reads = [RUNNING, ended];
    const said = [];
    const shown = bareMount(MercbotSettingsFiles, { onNotify: (message) => said.push(message) });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(2000);
    shown.unmount();
    return said;
  }

  it("says where the files are now kept", async () => {
    expect(await saidAtEnd({ kind: "webdav", driveAccounts: [], webdav: true, move: { status: "done", from: MERCBOT, to: NEXTCLOUD } }))
      .toEqual(["This home's files are now kept in Nextcloud"]);
  });

  it("cancelled, says the files are still kept where they were", async () => {
    expect(await saidAtEnd({ ...ON_MERCBOT, move: { status: "cancelled", from: MERCBOT, to: NEXTCLOUD } }))
      .toEqual(["Move cancelled. This home's files are still kept on Mercbot"]);
  });
});
