import assert from "node:assert/strict";
import test from "node:test";
import { refuseWork } from "../../packages/account/src/server/meter.js";
import { buildWebTools } from "../../packages/bots/src/server/webTools.js";
import { createTurnAsks } from "../../packages/bots/src/server/askCards.js";

// The web tools' own rules (webTools.js, D14, D-186, D-187), each on its own, with a stand-in for the chat's computer
// (`computer`) answering as computerService does: what the bot is told, and the cards left under the reply.
const marked = (text) => `[${text}]`;

function tools({ computer = {}, decide = "allow", openLogins = async () => [], workingRequestId = null } = {}) {
  const after = [];
  const screenshots = [];
  const signIns = [];
  const decided = [];
  const browser = { tabs: null, finished: false };
  const built = buildWebTools({
    turns: { messages: async () => [] },
    account: { openLogins },
    call: {},
    approvals: { decide: async (description) => (decided.push(description), decide) },
    computer: { screenshot: async () => "shot.jpg", status: async () => null, ...computer },
    computerId: "14",
    chatId: "14",
    userId: "12",
    signedIn: async (signIn) => signIns.push(signIn),
    workingRequestId,
    after,
    screenshots,
    untrusted: marked,
    inTime: (work) => work,
    browser,
    asked: createTurnAsks({ names: async () => new Map(), after })
  });
  return { ...built, after, screenshots, signIns, decided, browser };
}

test("a hand-over's task shows with a password in it blanked, and a name / password pair as the name alone", async () => {
  const first = tools();
  assert.deepEqual(await first.askForHelp.execute({ task: "Sign in, the password is Hunter-22" }), {
    status: "waiting_for_user",
    note: "Say the page is open and the screen is theirs now, then stop."
  });
  const second = tools();
  await second.askForHelp.execute({ task: "Sign in as pat@example.com / Hunter-22" });
  assert.deepEqual([first.after, second.after.map((card) => card.body.task)], [
    [{ kind: "handover", role: "bot", body: { task: "Sign in, the password is •••", status: "pending", screenshot: "shot.jpg" } }],
    ["Sign in as pat@example.com"]
  ]);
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

test("a saved login says the chat's computer signed in to the site only once its password was typed", async () => {
  const login = { id: "3", label: "example.com", website: "example.com", username: "pat", password: "s3cret!" };
  const signInsFor = async (filled) => {
    const run = tools({ openLogins: async () => [login], computer: { fill: async () => ({ filled, screenshot: "1.jpg" }) } });
    await run.signInWithSavedLogin.execute({ site: "example.com" });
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
  const { openOnScreen } = tools({ computer: { open: async (computerId, path) => (opened.push([computerId, path]), { state: "awake" }) } });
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
  const { openOnScreen } = tools({ computer: { open: async (computerId, path) => opened.push(path) } });
  assert.deepEqual([await openOnScreen.execute({ path: "/files/bot/notes.docx" }), opened], [
    { error: "The chat's computer has /files/chat and /files/shared, not /files/bot: copy the file to /files/chat first, then open it from there." },
    []
  ]);
});

test("open_on_screen that the computer refuses says why", async () => {
  const open = async () => {
    throw new Error("There's no app for this file on the computer.");
  };
  const { openOnScreen } = tools({ computer: { open } });
  assert.deepEqual(await openOnScreen.execute({ path: "/files/chat/song.mp3" }),
    { error: "Couldn't open it on your screen: There's no app for this file on the computer." });
});
