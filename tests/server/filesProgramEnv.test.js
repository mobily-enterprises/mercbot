import assert from "node:assert/strict";
import { chmod, mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runSandboxed, sandboxMemory, sandboxPlace, sandboxSpec } from "../../packages/files/src/server/gvisor.js";
import { createOfficeApps } from "../../packages/files/src/server/officeApps.js";
import { createRemoteMounts } from "../../packages/files/src/server/remoteMounts.js";
import { commandParts, createShell } from "../../packages/files/src/server/shell.js";
import { BASICS, SECRETS, envIn, useProcessEnv } from "../support/programEnv.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// The programs the files package starts on this server (gVisor's runsc for the bots' commands, their computer's
// command-line session, the office apps, their MCP servers and voice memos; rclone for a home's own storage) get the
// machine's basics and what each needs, never the server's whole environment, where its secrets are: a program, or one
// it starts, can't read them. Each stand-in keeps the environment it was started with exactly as it got it
// (/proc/<pid>/environ), one file a run, named after its command.

/** A stand-in runsc keeping each run's environment by its command in `seen`. `run` answers an office app's MCP
 * initialize and tools/list on stdin; a sandbox whose id holds "mb-hold-" says "held" once its environment is kept, then
 * stays up until it's killed. */
async function standInRunsc(dir, seen) {
  const runsc = path.join(dir, "runsc");
  await writeFile(runsc, `#!/bin/sh
for arg do case "$arg" in run|exec|delete|kill|events) verb="$arg"; break ;; esac; done
cat /proc/$$/environ > '${seen}/runsc-'"$verb"'-'$$'.env'
case "$verb:$*" in
  run:*mb-hold-*) echo held; exec sleep 1000 ;;
  run:*) while IFS= read -r line; do
      case "$line" in
        *'"initialize"'*) printf '%s\\n' '{"jsonrpc":"2.0","id":1,"result":{}}' ;;
        *'"tools/list"'*) printf '%s\\n' '{"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"open","description":"Opens a document."}]}}' ;;
      esac
    done ;;
esac
exit 0
`);
  await chmod(runsc, 0o755);
  return runsc;
}

/** Every environment kept in `seen`, by the stand-in's command: { "runsc-run": [env, ...], ... }. */
async function seenEnvs(seen) {
  const kept = {};
  for (const file of (await readdir(seen)).sort()) {
    const name = file.replace(/-\d+\.env$/u, "");
    (kept[name] ??= []).push(await envIn(path.join(seen, file)));
  }
  return kept;
}

/** A server's tools with a stand-in runsc, the toolbox and the office apps, its environment the server's with its
 * secrets, and this process's environment the same, as the server's own is. */
async function serverWithRunsc(context, prefix) {
  const dir = await tempFolder(context, prefix);
  const seen = path.join(dir, "seen");
  const scratch = path.join(dir, "tmp");
  const tools = path.join(dir, "tools");
  const toolbox = path.join(dir, "toolbox");
  await Promise.all([mkdir(seen), mkdir(scratch), mkdir(path.join(toolbox, "etc"), { recursive: true })]);
  await writeFile(path.join(toolbox, "etc", "mercbot-toolbox"), "");
  for (const bin of ["wordcraft", "gridcraft", "deckcraft", "pdfcraft"]) {
    await mkdir(path.join(tools, "apps", bin, "bin"), { recursive: true });
    await writeFile(path.join(tools, "apps", bin, "bin", `${bin}-cli`), "");
  }
  await mkdir(path.join(tools, "piper"), { recursive: true });
  await writeFile(path.join(tools, "piper", "piper"), "");
  const basics = { ...BASICS, TMPDIR: scratch };
  const env = {
    ...basics,
    ...SECRETS,
    MERCBOT_RUNSC: await standInRunsc(dir, seen),
    MERCBOT_TOOLS_DIR: tools,
    MERCBOT_TOOLBOX_DIR: toolbox
  };
  useProcessEnv(context, env);
  const store = fileStoreIn(path.join(dir, "files"));
  const place = store.placeFor({ homeId: 3, chatId: 12, chatKind: "public", botId: 7 });
  return { dir, seen, scratch, env, basics, store, place };
}

test("gVisor's runsc, running a sandbox, reading its memory, killing it, removing it and a gone server's, is given none of the server's secrets", async (context) => {
  const { seen, scratch, env, basics } = await serverWithRunsc(context, "mb-files-runsc-env-");
  // A sandbox a server that has gone left behind, removed when this one first starts one.
  await mkdir(path.join(scratch, "mercbot-shell", "2147483646-mb-left", "state"), { recursive: true });
  const place = sandboxPlace("hold");
  const spec = sandboxSpec({ runtimeEnv: env, args: ["/bin/true"], cwd: "/tmp", env: [], limits: commandParts.LIMITS });

  // Killed once its environment is kept: a run killed first, as a busy machine can start it late (runsc runs at nice
  // 10), keeps none, or an empty one read from a shell already gone.
  let onOutput;
  const held = new Promise((resolve) => (onOutput = (text) => text.includes("held") && resolve()));
  const job = await runSandboxed({ env, place, spec, maxSeconds: 600, memory: commandParts.LIMITS.sandboxMemory, onOutput });
  await held;
  assert.equal(await sandboxMemory(env, place), null);
  await job.kill("stopped");
  assert.equal((await job.done).killed, "stopped");

  const kept = await seenEnvs(seen);
  assert.deepEqual(Object.keys(kept), ["runsc-delete", "runsc-events", "runsc-kill", "runsc-run"]);
  for (const [name, envs] of Object.entries(kept)) {
    for (const got of envs) assert.deepEqual(got, basics, name);
  }
});

test("a bot's commands, in its computer's command-line session and in a sandbox of their own, run with a runsc given none of the server's secrets", async (context) => {
  const { seen, env, basics, store, place } = await serverWithRunsc(context, "mb-shell-env-");
  const gateway = async () => ({ close: async () => {}, begin: () => {}, notes: () => [], stats: { notPublic: 0 } });
  const shell = createShell({
    store,
    env,
    gateway,
    runs: { begin: async () => ({ id: 41 }), beat: async () => {}, finish: async () => ({}) },
    meter: { startComputation: async () => ({ blockSeconds: 3600, settle: async () => {}, renew: async () => true }) },
    internet: { limits: commandParts.LIMITS.internet, forGateway: () => ({ close: async () => {} }) }
  });
  const command = { place, workspaceId: 3, botId: 7, chatBotId: "5", script: "true" };

  assert.notEqual(await shell.attach({ key: "5", place }), null);
  assert.equal((await shell.start(command)).status, "done");
  // A command with more read-only folders keeps to a fresh sandbox of its own.
  assert.equal((await shell.start({ ...command, readOnly: ["shared"] })).status, "done");
  await shell.detach("5");

  const kept = await seenEnvs(seen);
  // The session's and a command's memory are read (runsc events) only once their watch's time comes.
  assert.deepEqual(Object.keys(kept).filter((name) => name !== "runsc-events"), ["runsc-delete", "runsc-exec", "runsc-run"]);
  for (const [name, envs] of Object.entries(kept)) {
    for (const got of envs) assert.deepEqual(got, basics, name);
  }
});

test("an office app's MCP server, a document read for the bot and a voice memo run with a runsc given none of the server's secrets", async (context) => {
  const { dir, seen, env, basics, store, place } = await serverWithRunsc(context, "mb-office-env-");
  const target = path.join(dir, "memo.wav");
  // Piper's WAV (the stand-in makes none): its 44-byte header, 16000 samples a second, and two samples.
  const wav = Buffer.alloc(48);
  wav.writeUInt32LE(16000, 24);
  wav.writeInt16LE(100, 44);
  wav.writeInt16LE(-200, 46);
  await writeFile(target, wav);
  const office = createOfficeApps({ store: { ...store, resolve: async () => target }, env });

  const apps = office.session(place);
  assert.equal(await apps.help("word"), "open: Opens a document.");
  apps.close();
  assert.equal(await office.textOf(place, "/files/chat/notes.docx"), "");
  assert.deepEqual(await office.voiceMemo(place, "Hello", "/files/chat/memo.wav"), {
    path: "/files/chat/memo.wav",
    seconds: 0,
    waveform: [0.5, 1, ...Array(38).fill(0)]
  });

  const kept = await seenEnvs(seen);
  assert.deepEqual(Object.keys(kept), ["runsc-delete", "runsc-run"]);
  assert.equal(kept["runsc-run"].length, 3, "the MCP server, the read and the memo each ran once");
  for (const [name, envs] of Object.entries(kept)) {
    for (const got of envs) assert.deepEqual(got, basics, name);
  }
});

test("rclone, preparing a storage's password and copying a home's files, is given only PATH and its remote's settings", async (context) => {
  const dir = await tempFolder(context, "mb-rclone-env-");
  const seen = path.join(dir, "seen");
  const bin = path.join(dir, "tools", "bin");
  await Promise.all([mkdir(seen), mkdir(bin, { recursive: true })]);
  await writeFile(path.join(bin, "rclone"), `#!/bin/sh
cat /proc/$$/environ > '${seen}/rclone-'"$1"'.env'
[ "$1" = obscure ] && printf 'obscured-password'
exit 0
`);
  await chmod(path.join(bin, "rclone"), 0o755);
  const env = { ...BASICS, ...SECRETS, MERCBOT_TOOLS_DIR: path.join(dir, "tools") };
  useProcessEnv(context, env);
  const mounts = createRemoteMounts({ env, dataDir: dir });
  context.after(() => mounts.closeAll());
  const webdav = { kind: "webdav", url: "https://dav.example.com", user: "pat", password: "webdav-password" };

  const ran = await mounts.transfer("7", ["size", "--json", "dst:Mercbot"], { dst: webdav });

  assert.deepEqual(ran, { code: 0, stdout: "", errors: [], started: true });
  assert.deepEqual(await envIn(path.join(seen, "rclone-obscure.env")), { PATH: BASICS.PATH });
  assert.deepEqual(await envIn(path.join(seen, "rclone-size.env")), {
    PATH: BASICS.PATH,
    RCLONE_CONFIG_DST_TYPE: "webdav",
    RCLONE_CONFIG_DST_URL: "https://dav.example.com",
    RCLONE_CONFIG_DST_VENDOR: "other",
    RCLONE_CONFIG_DST_USER: "pat",
    RCLONE_CONFIG_DST_PASS: "obscured-password"
  });
});
