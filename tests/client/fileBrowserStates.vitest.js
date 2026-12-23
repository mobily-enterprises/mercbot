import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTurn, promiseSteps } from "./settle.js";
import { rendered, textOf } from "./ssrRendered.js";
import { rule, stylesOf } from "./componentStyles.js";

// The file browser's states (D-47): a folder or the places that couldn't load say so in Mercbot's words when the
// transport failed, and in the server's own when it refused; an empty folder says what goes there and offers Upload; a
// name cut short keeps its whole name to read; and a New folder sent twice (Enter, then Enter again while it's made)
// makes one. The file routes are stand-ins answering as `api` says.
const api = vi.hoisted(() => ({ list: null, places: null, makeFolder: null, send: null, made: [], reported: [] }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/error", () => ({ useShellWebErrorRuntime: () => ({ report: (entry) => api.reported.push(entry.message) }) }));
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({
  ...(await original()),
  sendToFolder: async (botId, file, folder) => (api.send ? api.send(file) : { path: `${folder}/${file.name}` }),
  filesApi: {
    places: async () => api.places(),
    list: async (botId, folder) => api.list(folder),
    makeFolder: async (botId, path) => api.makeFolder(path)
  }
}));
const { default: FileBrowser } = await import("../../src/components/files/FileBrowser.vue");

const PLACES = { places: [{ kind: "home" }, { kind: "chat", chatId: "21", title: "Old trip", private: true, direct: null, archived: true }] };
// The transport's own failures, as JSKIT's HTTP client makes them (http-runtime errors.js).
const dropped = () => Object.assign(new Error("Network request failed."), { status: 0 });
const hidden = () => Object.assign(new Error("Internal server error."), { status: 500 });

beforeEach(() => {
  api.places = async () => PLACES;
  api.list = async (folder) => ({ path: folder, entries: [] });
  api.makeFolder = async (path) => {
    api.made.push(path);
    return { path };
  };
  api.send = null;
  api.made = [];
  api.reported = [];
});

/** The browser's words once `ready(setup)` holds, after `work(setup)` runs. */
async function browserText(props = {}, { ready = (setup) => Boolean(setup.current || setup.failure), work = async () => {} } = {}) {
  const { html } = await rendered(FileBrowser, props, async (setup) => {
    await promiseSteps();
    expect(ready(setup)).toBe(true);
    await work(setup);
  }, { clientWidth: 1280 });
  return html;
}
/** The words of the problem's alert (a tonal error v-alert, docs/ui-style.md section 9), its Try again included. */
function problem(html) {
  const start = html.lastIndexOf("<div", html.indexOf("mb-files__problem"));
  if (start < 0 || html.indexOf("mb-files__problem") < 0) return "";
  let depth = 0;
  for (const tag of html.slice(start).matchAll(/<\/?div\b[^>]*>/gu)) {
    depth += tag[0].startsWith("</") ? -1 : 1;
    if (!depth) return textOf(html.slice(start, start + tag.index + tag[0].length));
  }
  return "";
}

describe("a folder or the places that couldn't load", () => {
  it("says the files couldn't load when the connection dropped or the server failed out of sight, never their words", async () => {
    const shown = [];
    for (const failure of [dropped, hidden]) {
      api.list = async () => {
        throw failure();
      };
      const html = await browserText();
      shown.push(problem(html));
    }
    expect(shown).toEqual(["The files couldn't load. Couldn't reach Mercbot. Check your connection and try again. Try again", "The files couldn't load. Something went wrong on Mercbot's side. Try again. Try again"]);
  });

  it("shows the server's own words when it refused the folder", async () => {
    api.list = async () => {
      throw Object.assign(new Error("You can't open this chat's files."), { status: 403 });
    };
    const html = await browserText();
    expect(problem(html)).toBe("You can't open this chat's files. Try again");
  });

  it("says the places couldn't load when the server failed out of sight, never its bare failure", async () => {
    api.places = async () => {
      throw hidden();
    };
    const html = await browserText({}, { ready: (setup) => Boolean(setup.placesProblem) });
    expect(problem(html)).toBe("The places couldn't load. Something went wrong on Mercbot's side. Try again. Try again");
  });
});

describe("a folder while it loads", () => {
  // The rows' geometry: a row is its More button's 32px (Vuetify's x-small icon button) beside a 13px name in 6px 8px.
  const css = stylesOf("components/files/FileBrowser.css");

  it("shows three skeleton rows where its rows will be, each a row's 32px with its name's inset, so nothing jumps", async () => {
    api.list = () => new Promise(() => {});
    const html = await browserText({}, { ready: (setup) => Boolean(setup.place) });
    const skeleton = /<div class="v-skeleton-loader[^"]*mb-files__skeleton[\s\S]*?<\/section>/u.exec(html)?.[0] || "";
    expect(skeleton.match(/\bv-skeleton-loader__list-item\b/gu)?.length).toBe(3);
    expect(rule(css, ".mb-files__skeleton :deep(.v-skeleton-loader__list-item)")).toEqual({ height: "32px", margin: "0", padding: "0 8px" });
  });
});

describe("an empty folder", () => {
  it("says what goes in a place with nothing yet, and offers Upload files", async () => {
    const html = await browserText();
    expect(textOf(/<p class="mb-files__empty"[\s\S]*?<\/p>/u.exec(html)?.[0] || "")).toBe("Nothing here yet. Upload files or make a folder to keep them here. Upload files");
  });

  it("offers no Upload in an archived chat, which takes nothing new", async () => {
    const oldTrip = { id: "21", title: "Old trip", kind: "private", bots: [], people: [], archivedAt: "2026-01-01T00:00:00Z" };
    const html = await browserText({ chat: oldTrip });
    const empty = [...html.matchAll(/<p class="mb-files__empty"[\s\S]*?<\/p>/gu)].map(([found]) => textOf(found));
    expect(empty).toEqual(["This chat is archived: nothing new can go in it.", "Nothing here yet."]);
  });
});

describe("a file's row", () => {
  it("keeps a long name whole in its title, where the row cuts it short", async () => {
    const name = "Quarterly household budget with every receipt scanned since 2019.xlsx";
    api.list = async (folder) => ({ path: folder, entries: [{ path: `${folder}/${name}`, size: 2048, modified: "2026-11-20T10:00:00Z" }] });
    const html = await browserText();
    expect(html).toContain(`<span class="mb-files__name" title="${name}">${name}</span>`);
  });
});

describe("New folder", () => {
  it("names its button Make folder", async () => {
    const said = [];
    await browserText({}, {
      work: async (setup) => {
        setup.startDialog("folder");
        said.push(setup.dialogAction);
      }
    });
    expect(said).toEqual(["Make folder"]);
  });

  it("makes one folder when it's sent again while the first is being made", async () => {
    const finishes = [];
    api.makeFolder = (path) => new Promise((resolve) => {
      api.made.push(path);
      finishes.push(() => resolve({ path }));
    });
    await browserText({}, {
      work: async (setup) => {
        setup.startDialog("folder");
        setup.dialog.name = "Receipts";
        const first = setup.saveDialog();
        const second = setup.saveDialog();
        await promiseSteps();
        expect(finishes.length).toBeGreaterThan(0);
        for (const finish of finishes) finish();
        await Promise.all([first, second]);
      }
    });
    expect(api.made).toEqual(["/files/shared/Receipts"]);
  });

  it("says the folder couldn't be made when the connection dropped, never the transport's words", async () => {
    api.makeFolder = async () => {
      throw dropped();
    };
    await browserText({}, {
      work: async (setup) => {
        setup.startDialog("folder");
        setup.dialog.name = "Receipts";
        await setup.saveDialog();
      }
    });
    expect(api.reported).toEqual(["The folder couldn't be made. Couldn't reach Mercbot. Check your connection and try again."]);
  });

  // Quality pass: a name the server turned down is said beside the field it's typed in, the dialog kept open with it.
  it("says why the name was turned down beside its field, keeping the dialog open with the name typed", async () => {
    const taken = "There's already a file or folder called Receipts there. Choose another name.";
    api.makeFolder = async () => {
      throw Object.assign(new Error(taken), { status: 409, code: "files_name_taken" });
    };
    const shown = [];
    await browserText({}, {
      work: async (setup) => {
        setup.startDialog("folder");
        setup.dialog.name = "Receipts";
        await setup.saveDialog();
        shown.push(setup.dialog.open, setup.dialog.name, setup.dialog.error);
      }
    });
    expect([shown, api.reported]).toEqual([[true, "Receipts", taken], []]);
  });
});

// Quality pass: a file that didn't go up keeps its card with why, in words the person can act on.
describe("a file that didn't upload", () => {
  it("says it didn't upload when the server failed out of sight, never its bare failure, and the server's refusal as it said it", async () => {
    const problems = [];
    for (const failure of [hidden(), Object.assign(new Error("That file is too big to add."), { status: 413 })]) {
      api.send = async () => {
        throw failure;
      };
      await browserText({}, {
        work: async (setup) => {
          setup.uploadChosen({ target: { files: [new File(["a"], "menu.md")], value: "x" } });
          await promiseSteps();
          expect(setup.uploads[0]?.problem).toBeTruthy();
          problems.push(setup.uploads[0].problem);
        }
      });
    }
    expect(problems).toEqual(["That file didn't upload. Something went wrong on Mercbot's side. Try again.", "That file is too big to add."]);
  });
});

// The folder's own buttons say what they do, an upload that went says so and where, and a folder's files are found by
// name as they're typed (UX pass).
describe("a folder's tools", () => {
  const FILES = { path: "/files/shared", entries: [
    { path: "/files/shared/Receipts", folder: true },
    { path: "/files/shared/budget.xlsx", size: 2048, modified: "2026-12-01T10:00:00Z" },
    { path: "/files/shared/recipes.md", size: 300, modified: "2026-12-01T10:00:00Z" }
  ] };

  it("names New folder and Upload in words", async () => {
    api.list = async () => FILES;
    const html = textOf(await browserText());
    expect(html).toContain("New folder Upload");
  });

  it("says the files that went up, and where", async () => {
    api.list = async () => FILES;
    await browserText({}, {
      work: async (setup) => {
        setup.uploadChosen({ target: { files: [new File(["a"], "menu.md"), new File(["b"], "list.md")], value: "x" } });
        await promiseSteps();
        expect(setup.uploads).toEqual([]);
        await nextTurn();
      }
    });
    expect(api.reported).toEqual(["Uploaded 2 files to Home files."]);
  });

  it("finds a folder's files by the letters typed, and says when none has them", async () => {
    api.list = async () => FILES;
    const shown = [];
    await browserText({}, {
      work: async (setup) => {
        setup.filter = "rec";
        shown.push(setup.shownEntries.map((entry) => entry.path));
        setup.filter = "zz";
        shown.push(setup.shownEntries.length, setup.filterEmpty);
      }
    });
    expect(shown).toEqual([["/files/shared/Receipts", "/files/shared/recipes.md"], 0, "Nothing in this folder matches “zz”."]);
  });
});
