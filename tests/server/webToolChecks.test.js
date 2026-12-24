import assert from "node:assert/strict";
import test from "node:test";
import { refuseWork } from "../../packages/account/src/server/meter.js";
import { buildWebTools } from "../../packages/bots/src/server/webTools.js";
import { createTurnAsks } from "../../packages/bots/src/server/askCards.js";
import { signInsWaiting } from "../../packages/bots/src/server/signInCodes.js";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";

// The web tools' own rules (webTools.js, D14, D-186, D-187), each on its own, with a stand-in for the chat's computer
// (`computer`) answering as computerService does: what the bot is told, and the cards left under the reply.
const marked = (text) => `[${text}]`;

/** A file of the chat's, as the file store finds it: every path is one unless `missing` names it. */
const filesThere = (...missing) => async (virtualPath) => {
  if (missing.includes(virtualPath)) throw Object.assign(new Error("That file isn't there any more."), { statusCode: 404, code: "files_file_gone" });
  return { virtualPath };
};

function tools({ computer = {}, decide = "allow", openLogins = async () => [], workingRequestId = null, existingFile = filesThere() } = {}) {
  const after = [];
  const screenshots = [];
  const signIns = [];
  const decided = [];
  const browser = { tabs: null, finished: false };
  // No card typed a login before this turn; one typed in it is said once a page shows the site took it (bug 60).
  const turns = { messages: async () => [], latestMessage: async () => null };
  const built = buildWebTools({
    turns,
    account: { openLogins },
    call: {},
    approvals: { decide: async (description) => (decided.push(description), decide) },
    computer: { screenshot: async () => "shot.jpg", status: async () => ({ state: "awake", url: "" }), ...computer },
    computerId: "14",
    chatId: "14",
    userId: "12",
    signIns: signInsWaiting({ signedIn: async (signIn) => signIns.push(signIn), turns, chatId: "14", call: {} }),
    workingRequestId,
    after,
    screenshots,
    untrusted: marked,
    inTime: (work) => work,
    browser,
    asked: createTurnAsks({ names: async () => new Map(), after }),
    existingFile
  });
  return { ...built, after, screenshots, signIns, decided, browser };
}

test("a hand-over's task shows with a password in it blanked, and a name / password pair as the name alone", async () => {
  const first = tools();
  assert.deepEqual(await first.askForHelp.execute({ task: "Sign in, the password is Hunter-22" }), {
    status: "waiting_for_user",
    note: "Say in a line that the screen is theirs now, then stop."
  });
  const second = tools();
  await second.askForHelp.execute({ task: "Sign in as pat@example.com / Hunter-22" });
  assert.deepEqual([first.after, second.after.map((card) => card.body.task)], [
    [{ kind: "handover", role: "bot", body: { task: "Sign in, the password is •••", status: "pending", screenshot: "shot.jpg" } }],
    ["Sign in as pat@example.com"]
  ]);
});

// Bug 103: a "Your turn" card said to check the shop's checkout while its screen showed a product page. The bot is told
// the page its screen is on as the card shows it, to say which page that is, never that a page is open that isn't.
test("a hand-over tells the bot the page its screen is on, to say which it is, never that another page is open", async () => {
  const { askForHelp } = tools({ computer: { status: async () => ({ state: "awake", url: "https://www.bikesonline.com.au/reid-cycles-x?variant=2#top" }) } });
  assert.deepEqual(await askForHelp.execute({ task: "Check the checkout and pay" }), {
    status: "waiting_for_user",
    note: "The card shows your screen as it is now, on [www.bikesonline.com.au/reid-cycles-x]. In one line say which page that is " +
      "and that the screen is theirs now, then stop. If it isn't the page your card asks them to use, say so plainly: never say a " +
      "page is open that isn't this one."
  });
});

test("a second hand-over in one reply posts no second card", async () => {
  const { askForHelp, after } = tools();
  await askForHelp.execute({ task: "Sign in to example.com" });
  await askForHelp.execute({ task: "Press Post" });
  assert.deepEqual(after.map((card) => card.body.task), ["Sign in to example.com"]);
});

test("a page with something covering it says what, and to deal with it before saying what's there", async () => {
  const page = { url: "https://news.example/", status: 200, title: "News", text: "Headlines", covering: "We value your privacy", screenshot: "1.jpg" };
  const { openWebPage } = tools({ computer: { browse: async () => page } });
  const opened = await openWebPage.execute({ url: "https://news.example/" });
  assert.deepEqual([opened.covered, opened.note], [
    "[We value your privacy]",
    "Something is covering the page on screen, so the person can't see what's behind it. Deal with it first (use_web_page, e.g. reject or close it, never accepting anything on their behalf beyond cookies being refused or a box closed), then read the page again before saying what's there."
  ]);
});

// "Pages it used" under the reply shows the pages the bot read, never a search engine's results that led to them.
test("a search engine's results page gets no picture under the reply, a site's page does", async () => {
  const pages = {
    "https://www.google.com/search?q=rome+museums": { title: "rome museums - Google Search", screenshot: "1.jpg" },
    "https://www.bing.com/search?q=rome": { title: "rome - Search", screenshot: "2.jpg" },
    "https://duckduckgo.com/?q=rome": { title: "rome at DuckDuckGo", screenshot: "3.jpg" },
    "https://museums.example/rome?q=open": { title: "Rome's museums", screenshot: "4.jpg" }
  };
  const { openWebPage, screenshots } = tools({ computer: { browse: async (_id, url) => ({ url, status: 200, text: "", ...pages[url] }) } });
  for (const url of Object.keys(pages)) await openWebPage.execute({ url });
  assert.deepEqual(screenshots, [{ name: "4.jpg", caption: "Rome's museums" }]);
});

test("a tab with no title yet is listed so, and one tab is said as one", async () => {
  const tabs = [{ tab: 1, title: "", url: "about:blank", current: true }];
  const { browserTabs, browser } = tools({ computer: { tabs: async () => ({ tabs }) } });
  assert.deepEqual(await browserTabs.execute({ action: "list" }), {
    tabs: [{ tab: 1, title: "[(no title yet)]", url: "about:blank", current: true }],
    tabsNote: "1 tab is open now, exactly these."
  });
  assert.equal(browser.tabs, tabs, "the reply's check reads the tabs as the computer said them");
});

test("a page that couldn't open says so with why; a step still going says only that", async () => {
  const still = Object.assign(new Error("Opening the page is still going: look again in a moment."), { stillGoing: true });
  const browse = async (_id, url) => {
    throw url.includes("slow") ? still : new Error("The computer isn't awake.");
  };
  const { openWebPage } = tools({ computer: { browse } });
  assert.deepEqual(await openWebPage.execute({ url: "https://a.example/" }), { error: "Couldn't open that page: The computer isn't awake." });
  assert.deepEqual(await openWebPage.execute({ url: "https://slow.example/" }), { error: "Opening the page is still going: look again in a moment." });
});

// A start that failed (the computer's wake) throws its own error, which can name a server path or a program's output: the
// bot is told the start's failure as the computer tells its people (its status' error), never that error.
test("a page that couldn't open because the computer didn't start says so as the computer's people see it, never its own error", async () => {
  const browse = async () => {
    throw new Error("tar failed: /srv/mercbot/.data/computers/chat-14/Default: Permission denied");
  };
  const { openWebPage } = tools({ computer: { browse, status: async () => ({ state: "asleep", url: "", error: "The computer couldn't start." }) } });
  assert.deepEqual(await openWebPage.execute({ url: "https://a.example/" }), { error: "Couldn't open that page: The computer couldn't start." });
});

test("a step that failed on a computer that couldn't say how it is says only that the computer couldn't start", async () => {
  const act = async () => {
    throw new Error("spawn /usr/bin/Xvfb EACCES");
  };
  const { useWebPage } = tools({ computer: { act, status: async () => { throw new Error("connect ECONNREFUSED 10.0.0.4:5432"); } } });
  assert.deepEqual(await useWebPage.execute({ instruction: "Click Next", final: false }), { error: "That didn't work: The computer couldn't start." });
});

test("a final step waits on a card asking to go ahead, for the request it works on, with nothing submitted", async () => {
  const acted = [];
  const { useWebPage, after, screenshots } = tools({ decide: "ask", workingRequestId: 31, computer: { act: async (...args) => acted.push(args) } });
  assert.deepEqual(await useWebPage.execute({ instruction: "Click Post", final: true }), {
    status: "waiting_for_approval",
    note: "Nothing has been submitted. Summarise exactly what's filled in and say it's waiting for their OK on the card below."
  });
  assert.deepEqual(after, [{
    kind: "choice",
    role: "bot",
    body: {
      purpose: "approval",
      question: "Shall I go ahead and click Post?",
      options: ["Go ahead", "Don't do it"],
      multi: false,
      chosen: null,
      action: { id: "use_web_page", args: { instruction: "Click Post" } },
      requestId: "31"
    }
  }]);
  assert.deepEqual([screenshots, acted], [[{ name: "shot.jpg", caption: "Ready to go ahead" }], []]);
});

test("a final step whose instruction also names a sign-in still waits on a card", async () => {
  const acted = [];
  const { useWebPage, after } = tools({ decide: "ask", computer: { act: async (...args) => acted.push(args) } });
  assert.deepEqual(await useWebPage.execute({ instruction: "Click Place order next to Sign in", final: true }), {
    status: "waiting_for_approval",
    note: "Nothing has been submitted. Summarise exactly what's filled in and say it's waiting for their OK on the card below."
  });
  assert.deepEqual([after.map((card) => card.body.action.id), acted], [["use_web_page"], []]);
});

// A form's own final buttons (Submit, Confirm, Reply, Sign up, Place…) beside a sign-in are as final as the words above.
for (const instruction of ["Click Submit next to Sign in", "Click Confirm under Log in", "Click Reply as the login shown", "Click Sign up below Sign in"]) {
  test(`a final step "${instruction}" still waits on a card`, async () => {
    const acted = [];
    const { useWebPage, after } = tools({ decide: "ask", computer: { act: async (...args) => acted.push(args) } });
    assert.equal((await useWebPage.execute({ instruction, final: true })).status, "waiting_for_approval");
    assert.deepEqual([after.map((card) => card.body.action.id), acted], [["use_web_page"], []]);
  });
}

test("a final step that only signs in asks nothing: signing in is never a step to approve", async () => {
  const { useWebPage, after, decided } = tools({ decide: "ask" });
  await useWebPage.execute({ instruction: "Click Sign in", final: true });
  assert.deepEqual([decided, after], [[], []]);
});

test("a second final step while one waits for its OK asks nothing more and stops", async () => {
  const { useWebPage, after, decided } = tools({ decide: "ask" });
  await useWebPage.execute({ instruction: "Click Post", final: true });
  assert.deepEqual(await useWebPage.execute({ instruction: "Click Share", final: true }), {
    status: "waiting_for_approval",
    note: "One step is already waiting for their OK on the card; stop here."
  });
  assert.deepEqual([decided, after.length], [["on a web page: Click Post"], 1]);
});

test("a final step that worked marks the reply's web work finished; one that didn't, or isn't final, doesn't", async () => {
  const outcome = (success, final) => {
    const run = tools({ computer: { act: async () => ({ success, message: "", url: "", title: "" }) } });
    return run.useWebPage.execute({ instruction: "Click Post", final }).then(() => run.browser.finished);
  };
  assert.deepEqual([await outcome(true, true), await outcome(false, true), await outcome(true, false)], [true, false, false]);
});

test("a saved login says the chat's computer signed in to the site only once its password was typed and the site took it", async () => {
  const login = { id: "3", label: "example.com", website: "example.com", username: "pat", password: "s3cret!" };
  const accepted = { success: true, message: "", url: "https://example.com/home", title: "Home", login: { password: false, code: false, refused: false } };
  const signInsFor = async (filled) => {
    const computer = { fill: async () => ({ filled, url: "https://example.com/login", screenshot: "1.jpg" }), act: async () => accepted };
    const run = tools({ openLogins: async () => [login], computer });
    await run.signInWithSavedLogin.execute({ site: "example.com" });
    await run.useWebPage.execute({ instruction: "Click Sign in", final: false });
    return run.signIns;
  };
  assert.deepEqual(await signInsFor(["username", "password"]), [{ label: "example.com", kind: "site" }]);
  assert.deepEqual(await signInsFor(["username"]), []);
});

test("the secure form is asked for once a reply, for the site named, with the sign-in page's address when it's a web one", async () => {
  const at = (url) => tools({ computer: { status: async () => ({ url }) } });
  const web = at("https://example.com/login");
  assert.deepEqual(await web.askForLogin.execute({ site: " example.com ", kind: "login" }), {
    status: "waiting_for_user",
    note: "Say the secure form is below and that you never see what they type; then stop."
  });
  assert.deepEqual(await web.askForLogin.execute({ site: "example.com", kind: "code" }), { status: "already asked" });
  const blank = at("about:blank");
  await blank.askForLogin.execute({ site: "example.com", kind: "code" });
  assert.deepEqual([web.after, blank.after.map((card) => card.body)], [
    [{ kind: "secure_form", role: "bot", body: { site: "example.com", form: "login", status: "pending", url: "https://example.com/login" } }],
    [{ site: "example.com", form: "code", status: "pending" }]
  ]);
});

test("a browser step refused without an ask says the refusal as it is, and leaves no card (D-281)", async () => {
  const act = async () => {
    throw refuseWork("This home's work is paused.", { code: "work_paused" });
  };
  const { useWebPage, after } = tools({ computer: { act } });
  assert.deepEqual([await useWebPage.execute({ instruction: "Click Next", final: false }), after], [{ error: "That didn't work: This home's work is paused." }, []]);
});

// A bot asked to put a document on its screen for the person opens it there as "Edit on computer" does (computer.open,
// D-23), rather than saying its office apps have no window (seen 19 Dec).
test("open_on_screen opens one of the chat's files in its app on the computer's screen and says to hand the screen over", async () => {
  const opened = [];
  const { openOnScreen } = tools({ computer: { botOpen: async (computerId, path) => (opened.push([computerId, path]), { state: "awake" }) } });
  assert.deepEqual([await openOnScreen.execute({ path: "/files/chat/homework-notes.docx" }), opened], [
    {
      status: "open",
      note: "/files/chat/homework-notes.docx is open in its app on your screen. Call ask_for_help now so the person can take over and work in it; what they save goes into that file."
    },
    [["14", "/files/chat/homework-notes.docx"]]
  ]);
});

test("open_on_screen refuses a file in /files/bot, which the chat's computer doesn't have, and opens nothing", async () => {
  const opened = [];
  const { openOnScreen } = tools({ computer: { botOpen: async (computerId, path) => opened.push(path) } });
  assert.deepEqual([await openOnScreen.execute({ path: "/files/bot/notes.docx" }), opened], [
    { error: "The chat's computer has /files/chat and /files/shared, not /files/bot: copy the file to /files/chat first, then open it from there." },
    []
  ]);
});

test("open_on_screen that the computer refuses says why", async () => {
  const botOpen = async () => {
    throw new Error("There's no app for this file on the computer.");
  };
  const { openOnScreen } = tools({ computer: { botOpen } });
  assert.deepEqual(await openOnScreen.execute({ path: "/files/chat/notes.docx" }),
    { error: "Couldn't open it on your screen: There's no app for this file on the computer." });
});

// Waking the computer takes time and counts it (D-73): a file that no office app opens, or that isn't there, is refused
// in words first, as the person's Edit on computer refuses it, and the computer isn't woken for it.
test("open_on_screen refuses a file no office app opens, and doesn't wake the computer for it", async () => {
  const opened = [];
  const { openOnScreen } = tools({ computer: { botOpen: async (computerId, path) => opened.push(path) } });
  assert.deepEqual([await openOnScreen.execute({ path: "/files/chat/song.mp3" }), opened], [
    { error: "No office app opens /files/chat/song.mp3: open_on_screen opens documents, spreadsheets, presentations and PDFs." },
    []
  ]);
});

test("open_on_screen refuses a file that isn't there, and doesn't wake the computer for it", async () => {
  const opened = [];
  const { openOnScreen } = tools({
    computer: { botOpen: async (computerId, path) => opened.push(path) },
    existingFile: filesThere("/files/chat/blank.docx")
  });
  assert.deepEqual([await openOnScreen.execute({ path: "/files/chat/blank.docx" }), opened], [
    { error: "There's no file /files/chat/blank.docx: check its path with list_files, or make it there first (a blank one with use_app or run_command)." },
    []
  ]);
});

// While a person has control of the chat's computer, the bot doesn't act on it (D16): open_on_screen is the bot's own
// open, held off as its other steps are, never the person's Edit on computer, which goes on while they have it.
test("open_on_screen while a person has control of the computer opens nothing and says who has it", async () => {
  const opened = [];
  const open = async (computerId, path) => (opened.push(path), { state: "awake" });
  const botOpen = async () => {
    throw Object.assign(new Error("Pat has control of this chat's computer. Wait until they hand it back."), {
      statusCode: 409, code: "computer_person_in_control"
    });
  };
  const { openOnScreen } = tools({ computer: { open, botOpen } });
  assert.deepEqual([await openOnScreen.execute({ path: "/files/chat/notes.docx" }), opened], [
    { error: "Couldn't open it on your screen: Pat has control of this chat's computer. Wait until they hand it back." },
    []
  ]);
});

// A turn's open_on_screen looks for its file among that turn's own files (its place), before the computer is woken.
test("a turn's open_on_screen looks for its file in the turn's files before waking the computer", async () => {
  const looked = [];
  const opened = [];
  const place = Object.freeze({ chat: "/data/chat-14", shared: "/data/home-11" });
  const existingFile = async (where, virtualPath) => {
    looked.push([where, virtualPath]);
    throw Object.assign(new Error("That file isn't there any more."), { statusCode: 404, code: "files_file_gone" });
  };
  const run = buildTools(turnDoubles({
    seat: Object.freeze({ id: "13", workspace_id: "11", user_id: "12", chat_id: "14", chat_bot_id: "9", chat: { id: "14", kind: "private" } }),
    place,
    files: { store: { existingFile } },
    computer: { botOpen: async (computerId, path) => opened.push(path), status: async () => null }
  }));
  const answer = await run.tools.openOnScreen.execute({ path: "/files/chat/blank.docx" });
  assert.deepEqual([answer.error?.startsWith("There's no file /files/chat/blank.docx"), looked, opened],
    [true, [[place, "/files/chat/blank.docx"]], []]);
});
