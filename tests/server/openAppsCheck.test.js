import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { OPEN_CHECKED, craftCommand, reopenCommand } from "../../packages/computer/src/server/openApps.js";

// An office app on the computer's desktop opens its file by path, inside the desktop's sandbox, where the browser's
// profile is too (/profile: cookies, saved logins, coding tools' sign-ins). A bot can put a link where a file was after
// Mercbot checked it, so the app starts only through a check in the sandbox itself, which follows the path there and
// refuses a link or anything outside the computer's folders (openApps.js). The check is run here on this machine's own
// shell, as the sandbox runs it; tests/server/toolbox/desktopApps.toolbox.js runs it in gVisor on a link to /profile.

// A file name a bot could choose, which a shell would run if it were ever part of a command line.
const HOSTILE = "/files/chat/budget'$(touch PWNED)'`touch PWNED`;touch PWNED;\".csv";
const box = { exec: (argv) => ["runsc", "exec", "desktop", ...argv] };
const REFUSAL = (file) => `${file} wasn't opened: only a file in the computer's folders opens, by its own path, never through a link.\n`;

test("an office app on a file starts only through the desktop's check, the file's name passed as its own argument", () => {
  assert.deepEqual(craftCommand(box, "sheet", HOSTILE), [
    "runsc", "exec", "desktop", "/bin/sh", "-c", OPEN_CHECKED, "open", "/opt/apps/gridcraft/bin/gridcraft", HOSTILE
  ]);
  assert.deepEqual(reopenCommand(box, { app: "word", file: HOSTILE }), [
    "runsc", "exec", "desktop", "/bin/sh", "-c", OPEN_CHECKED, "open", "/opt/apps/wordcraft/bin/wordcraft", HOSTILE
  ]);
  assert.ok(OPEN_CHECKED.indexOf("realpath -e") < OPEN_CHECKED.indexOf("exec /usr/bin/env"), "the check comes before the app");
});

/** The check run on this machine with `app`, a stand-in that notes it ran, on `args`, in `dir`. */
function check(dir, app, ...args) {
  const ran = spawnSync("/bin/sh", ["-c", OPEN_CHECKED, "open", app, ...args], { cwd: dir, encoding: "utf8" });
  return { code: ran.status, out: ran.stdout, said: ran.stderr };
}

async function standInApp(context) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mb-open-check-"));
  context.after(() => rm(dir, { recursive: true, force: true }));
  const app = path.join(dir, "app");
  await writeFile(app, `#!/bin/sh\necho "$HOME $*" > ${dir}/ran\n`);
  await chmod(app, 0o755);
  await writeFile(path.join(dir, "budget.csv"), "item,cost\n");
  return { dir, app };
}

test("the desktop's check starts no app on a file outside the computer's folders, or on a name that holds a command, and says why", async (context) => {
  const { dir, app } = await standInApp(context);

  for (const file of [path.join(dir, "budget.csv"), HOSTILE, "/files/../etc/passwd"]) {
    assert.deepEqual(check(dir, app, file), { code: 3, out: "", said: REFUSAL(file) }, file);
  }
  assert.deepEqual([existsSync(path.join(dir, "ran")), existsSync(path.join(dir, "PWNED"))], [false, false]);
});

test("the desktop's check starts no app given more than one file", async (context) => {
  const { dir, app } = await standInApp(context);

  assert.deepEqual(check(dir, app, "/files/chat/a.csv", "/profile/Cookies"), {
    code: 3, out: "", said: "Not opened: an app opens one file at a time.\n"
  });
  assert.equal(existsSync(path.join(dir, "ran")), false);
});

test("an office app with no file, as the dock starts it, starts with the chat's app settings, once it says it's opening", async (context) => {
  const { dir, app } = await standInApp(context);

  assert.deepEqual(check(dir, app), { code: 0, out: "opening\n", said: "" });
  assert.equal(await readFile(path.join(dir, "ran"), "utf8"), "/files/chat/.apps \n");
});
