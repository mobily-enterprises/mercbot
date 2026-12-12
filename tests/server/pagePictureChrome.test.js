import assert from "node:assert/strict";
import { createServer } from "node:http";
import test, { after } from "node:test";
import { BOT, missing, servers } from "../support/chromeComputers.mjs";
import { moduleClock } from "../support/moduleClock.mjs";

// A computer's picture of a page is of the page drawn (D-154, 2026-12-07), with a real Chromium (chromeComputers.mjs).
// The owner's report: the bot opened X's sign-in page in a new tab and the picture under its reply was a plain white box,
// as X draws nothing until its scripts have run, while the page counted as open once it had loaded and its text had
// stayed the same, empty, for a second. Here /late draws its sign-in 1.5 seconds after it has loaded (its own delay, the
// subject here) and /never draws nothing at all. Each picture the computer keeps is kept by the test, in order. The
// picture's waits for /late run on the real clock, as the page's own delay runs in the browser's: a clock the test moved
// would pass the picture's whole wait before the browser's 1.5 seconds were up.

const pictures = [];
const kept = async (_computerId, jpeg) => {
  pictures.push(jpeg);
  return `shot-${pictures.length}`;
};

const PAGES = Object.freeze({
  "/first": "<title>First</title><h1>First page</h1>",
  "/late": "<title>Late sign-in</title><body style=\"margin:0\"><script>setTimeout(() => { document.body.innerHTML = " +
    "'<div style=\"width:600px;height:400px;background:#d00000\"></div><h1>Sign in to Late</h1>'; }, 1500);</script></body>",
  "/never": "<title>Never drawn</title><body></body>"
});

let site = "";
let computer = null;
let person = null;
if (!missing) {
  const context = { after };
  const server = createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html>${PAGES[new URL(request.url, "http://site").pathname] || ""}`);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  after(() => new Promise((resolve) => server.close(resolve)));
  site = `http://127.0.0.1:${server.address().port}`;
  const shared = await servers(context, { store: kept });
  computer = shared.server("first");
  person = shared.person;
  await computer.browse(BOT, `${site}/first`);
}

/**
 * A kept JPEG, drawn by the person's own browser: whether every pixel is the same colour, and whether the middle of the
 * late page's red block (300, 200) is red.
 */
async function looked(jpeg) {
  const page = await (await person()).newPage();
  try {
    return await page.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/jpeg;base64,${data}`;
      await image.decode();
      const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
      const drawing = canvas.getContext("2d");
      drawing.drawImage(image, 0, 0);
      const { data: pixels } = drawing.getImageData(0, 0, image.width, image.height);
      const uniform = pixels.every((value, at) => value === pixels[at % 4]);
      const [r, g, b] = drawing.getImageData(300, 200, 1, 1).data;
      return { uniform, red: r > 180 && g < 60 && b < 60 };
    }, Buffer.from(jpeg).toString("base64"));
  } finally {
    await page.close();
  }
}

test("a page that draws itself after it has loaded, opened in a new tab, is pictured once it has drawn", { skip: missing || false }, async () => {
  const before = pictures.length;
  const opened = await computer.browse(BOT, `${site}/late`, { newTab: true });
  assert.equal(opened.screenshot, `shot-${before + 1}`, "its one picture is kept");
  assert.equal(pictures.length, before + 1);
  assert.deepEqual(await looked(pictures.at(-1)), { uniform: false, red: true }, "the picture shows the sign-in it drew");
  assert.equal(opened.text, "Sign in to Late", "and its text is read once it has drawn too");
});

test("a page that draws nothing within the wait for it is pictured never, and the computer says it's still loading", { skip: missing || false }, async (context) => {
  // The picture's waits, which it pauses with the computer's own sleep (helperProcess.js).
  const clock = moduleClock(context, ["computer/src/server/pagePicture.js", "computer/src/server/helperProcess.js"]);
  const before = pictures.length;
  let answer = null;
  const opening = computer.browse(BOT, `${site}/never`, { newTab: true }).then((said) => {
    answer = said;
  });
  // Each wait the picture sets passes at its whole length once it's set; between them the browser answers in its time.
  while (!answer) {
    const next = Math.min(...[...clock.pending].map((timer) => timer.at));
    if (Number.isFinite(next)) await clock.advance(next - clock.now());
    else await new Promise((resolve) => setImmediate(resolve));
  }
  await opening;
  assert.deepEqual([answer.url, answer.screenshot, answer.stillLoading], [`${site}/never`, null, true]);
  assert.equal(pictures.length, before, "no picture of it is kept");
});
