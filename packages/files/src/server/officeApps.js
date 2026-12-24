import { execFile, spawn } from "node:child_process";
import { constants, existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { DB } from "./fileStore.js";
import { startMcp } from "./mcpClient.js";
import { sharedScratch, shellAvailable, toolsDir } from "./gvisor.js";
import { gvisorProcess } from "./shell.js";

// The office apps bots work with (D-20), installed by scripts/install-tools.sh. Every run is in
// the bots' gVisor sandbox (D-49), as their commands are: the toolbox, the apps, and only the
// place's folders, but no network at all (commands have a gateway, D-126). Nothing runs outside it: without gVisor and the toolbox
// the apps, previews and voice memos are simply unavailable.
export const APPS = {
  word: { bin: "wordcraft", label: "WordCraft", use: "documents: docx, odt, rtf, md, txt, html; saves pdf too" },
  sheet: { bin: "gridcraft", label: "GridCraft", use: "spreadsheets: xlsx, xls, ods, csv" },
  slides: { bin: "deckcraft", label: "DeckCraft", use: "presentations: pptx" },
  pdf: { bin: "pdfcraft", label: "PdfCraft", use: "PDFs: edit, fill forms, combine, split, redact, sign" }
};

// Which app turns a file into a PDF for the viewer, and how many pages it shows.
const CONVERTS = {
  docx: "word",
  doc: "word",
  odt: "word",
  rtf: "word",
  xlsx: "sheet",
  xls: "sheet",
  xlsm: "sheet",
  ods: "sheet",
  pptx: "slides"
};

// Which app reads a file's text for the bot.
const READS = {
  docx: "word",
  doc: "word",
  odt: "word",
  rtf: "word",
  html: "word",
  htm: "word",
  xlsx: "sheet",
  xls: "sheet",
  xlsm: "sheet",
  ods: "sheet",
  pptx: "slides",
  pdf: "pdf"
};

const PREVIEW_PAGES = 20;
const RESULT_LIMIT = 12000;

const READ_ONLY = ["chat", "bot", "shared"];

/**
 * The output of `argv`, run to its end in the gVisor sandbox with the place's folders (`readOnly` names folders it may
 * only read) and `out`, a scratch folder of this server's, at /out. `env` is the server's.
 */
async function sandboxOutput(env, dirs, argv, { out = null, readOnly = [], timeout } = {}) {
  const box = await gvisorProcess({
    runtimeEnv: env,
    dirs,
    args: argv,
    env: ["HOME=/tmp"],
    readOnly,
    mounts: out ? [{ source: out, destination: "/out" }] : []
  });
  try {
    return await new Promise((resolve, reject) => {
      const child = execFile(box.command, box.args, { env: box.env, timeout, maxBuffer: 8 * 1024 * 1024, killSignal: "SIGKILL" }, (error, stdout) => (
        error ? reject(error) : resolve(stdout)
      ));
      child.stdin.end();
    });
  } finally {
    await box.stop();
  }
}

// The most the server reads back of what a sandbox wrote: a page's picture, a record's document, a voice memo (3,000
// characters spoken take some 10 MB).
const OUTPUT_BYTES = Object.freeze({ page: 20 * 1024 * 1024, document: 100 * 1024 * 1024, memo: 32 * 1024 * 1024 });

/**
 * `work` given a path to the file `name` the sandbox wrote in its scratch folder `out`, as this server opened it
 * (/proc/<pid>/fd/<n>): never through a link at its name (a converter made to leave one by a crafted document would have
 * the server read its own files for it), never waiting on a pipe, and only a file of at most `most` bytes. Null, with
 * nothing done, when there's no such file.
 */
async function withOutput(out, name, most, work) {
  const handle = await fs.open(path.join(out, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null);
  if (!handle) return null;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > most) return null;
    return await work(`/proc/${process.pid}/fd/${handle.fd}`, handle);
  } finally {
    await handle.close();
  }
}

/** Which app opens a file on the bot's desktop, or null. */
export function appFor(virtualPath) {
  const ext = path.extname(virtualPath).slice(1).toLowerCase();
  return CONVERTS[ext] || (ext === "pdf" ? "pdf" : null);
}

/**
 * An app's icon in the tools folder.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 * @param {keyof typeof APPS} app
 */
export function appIcon(env, app) {
  const bin = APPS[app].bin;
  return path.join(toolsDir(env), "apps", bin, "share", "icons", "hicolor", "256x256", "apps", `ai.storyteller.${bin}.png`);
}

const cli = (app) => `/opt/apps/${APPS[app].bin}/bin/${APPS[app].bin}-cli`;

/** The model reads text; pictures an app returns are left out. */
function resultText(result) {
  const text = (result?.content || [])
    .map((part) => (part.type === "text" ? part.text : `(${part.type} left out)`))
    .join("\n");
  return text.length > RESULT_LIMIT ? `${text.slice(0, RESULT_LIMIT)}\n… (cut short)` : text;
}

// Mercbot's chart colours (ui-style.md §1: charts' colours come only from src/theme/palettes.js), the light series, as a
// chart picture sits on white paper in both themes. The client's copy is CHART_SERIES.light; tests/server/chartColours.test.js
// keeps the two equal.
export const CHART_SERIES_LIGHT = Object.freeze(["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#6250d6", "#e34948"]);

const BAR_LABEL_LENGTH = 18;

/** `name` in at most 18 characters: a longer one cut short, then "…" and `ending`. */
function shortened(name, ending = "") {
  const characters = [...name];
  if (characters.length <= BAR_LABEL_LENGTH) return name;
  return `${characters.slice(0, BAR_LABEL_LENGTH - 1 - [...ending].length).join("").trimEnd()}…${ending}`;
}

/**
 * A bar chart's category names, each in at most 18 characters: a longer one cut to 17 and "…"; where two different
 * names would then read the same, each keeps its last characters after the "…", and failing that its place, 1 first.
 */
function barCategories(names) {
  const clashes = (labels, index) => labels.some((label, other) => label === labels[index] && names[other] !== names[index]);
  const cut = names.map((name) => shortened(name));
  const ends = names.map((name, index) => (clashes(cut, index) ? shortened(name, [...name].slice(-6).join("").trimStart()) : cut[index]));
  return names.map((name, index) => (clashes(ends, index) ? shortened(name, ` ${index + 1}`) : ends[index]));
}

/**
 * The slides app's commands that draw a chart picture: the deck's six accent colours set to Mercbot's chart colours
 * first, so its series take them in order, then a blank slide and the chart. One series of columns: the highest stands
 * out in the second colour, as its own stacked series. A bar chart's names sit in a narrow column beside its bars, where
 * the app cuts a long one off unmarked, so each is shortened to 18 characters with "…", two that would read the same kept
 * apart (the caption keeps the full names).
 */
export function chartCommands({ title, type = "column", categories, series }) {
  if (type === "bar") categories = barCategories(categories);
  let drawn = { type, series };
  if (type === "column" && series.length === 1) {
    const values = series[0].values;
    const peak = values.indexOf(Math.max(...values));
    drawn = {
      type: "stackedColumn",
      series: [
        { name: series[0].name, values: values.map((value, index) => (index === peak ? 0 : value)) },
        { name: "Highest", values: values.map((value, index) => (index === peak ? value : 0)) }
      ]
    };
  }
  const colors = Object.fromEntries(CHART_SERIES_LIGHT.slice(0, 6).map((colour, index) => [`accent${index + 1}`, colour]));
  return [
    `design.colors=${JSON.stringify({ colors })}`,
    `slide.layout=${JSON.stringify({ layout: "blank" })}`,
    `insert.chart=${JSON.stringify({ type: drawn.type, rect: [40, 30, 880, 480], categories, series: drawn.series })}`,
    `chart.options=${JSON.stringify({ title, dataLabels: drawn.type !== "stackedColumn", legend: series.length > 1 ? "b" : null })}`
  ];
}

/**
 * The office apps' work for a place's files: app sessions, page pictures for the viewer, a file's
 * text, chart images and voice memos.
 * @param {object} dependencies
 * @param {import("./types.js").FileStore} dependencies.store
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} dependencies.env
 */
export function createOfficeApps({ store, env }) {
  let checked = null;
  const catalogs = new Map();

  /** Installed, with gVisor and the toolbox, checked once per server. */
  function available() {
    checked ??= (async () => {
      for (const app of Object.values(APPS)) {
        await fs.access(path.join(toolsDir(env), "apps", app.bin, "bin", `${app.bin}-cli`));
      }
      return shellAvailable(env);
    })().catch(() => false);
    return checked;
  }

  /**
   * The path a sandbox reads `virtualPath` at: as it is, but for a record's file in Database files, which the sandbox
   * may not hold (a table its reader can't read whole, D-130 amended 2026-12-23): that one is opened as the place's
   * reader may (the store refuses what they can't read) and copied into the scratch folder `out`, its /out.
   */
  async function givenIn(place, virtualPath, out) {
    if (!String(virtualPath).startsWith(`${DB}/`)) return virtualPath;
    const name = `given${path.extname(virtualPath).toLowerCase()}`;
    await store.withFile(place, virtualPath, (file) => fs.copyFile(file.real, path.join(out, name)));
    return `/out/${name}`;
  }

  /** Runs `work` with a scratch folder the sandbox may also write in (its /out), removed afterwards. */
  async function inScratch(prefix, work) {
    const out = await sharedScratch(env, prefix);
    try {
      return await work(out);
    } finally {
      await fs.rm(out, { recursive: true, force: true });
    }
  }

  /**
   * One reply's apps for one bot: each app starts on first use and keeps its open documents
   * until the reply ends.
   */
  function session(place) {
    const running = new Map();

    async function app(name) {
      if (!APPS[name]) throw new Error(`There's no app called ${name}. Use one of: ${Object.keys(APPS).join(", ")}.`);
      if (!await available()) throw new Error("The office apps aren't available on this server.");
      const current = running.get(name);
      if (current && !current.stopped) return current;
      const dirs = await store.sandboxFolders(place);
      const box = await gvisorProcess({ runtimeEnv: env, dirs, args: [cli(name), "mcp"], env: ["HOME=/tmp"] });
      const started = startMcp(box.command, box.args, { env: box.env });
      const close = started.close;
      started.close = () => {
        close();
        box.stop();
      };
      running.set(name, started);
      return started;
    }

    return {
      async help(name, tool) {
        if (!catalogs.has(name)) catalogs.set(name, await (await app(name)).tools());
        const tools = catalogs.get(name);
        if (!tool) return tools.map((entry) => `${entry.name}: ${String(entry.description || "").split("\n")[0]}`).join("\n");
        const entry = tools.find((candidate) => candidate.name === tool);
        if (!entry) throw new Error(`${APPS[name].label} has no tool called ${tool}.`);
        return JSON.stringify({ name: entry.name, description: entry.description, input: entry.inputSchema });
      },
      async call(name, tool, args) {
        const result = await (await app(name)).call(tool, args || {});
        return { ok: !result?.isError, text: resultText(result) };
      },
      close() {
        for (const started of running.values()) started.close();
        running.clear();
      }
    };
  }

  /**
   * The viewer's pictures of a document, spreadsheet, presentation or PDF: its first pages as
   * PNGs, made in one sandbox run (convert to PDF, then draw each page). Null for other kinds.
   */
  async function pagesOf(place, virtualPath) {
    const ext = path.extname(virtualPath).slice(1).toLowerCase();
    const converter = CONVERTS[ext];
    if ((!converter && ext !== "pdf") || !await available()) return null;
    const dirs = await store.sandboxFolders(place, { reading: true });
    const script = [
      "set -e",
      converter ? `${cli(converter)} convert "$1" /out/file.pdf >/dev/null` : "cp \"$1\" /out/file.pdf",
      "n=1",
      `while [ $n -le ${PREVIEW_PAGES + 1} ] && ${cli("pdf")} render /out/file.pdf --page $n --dpi 110` +
        " --out /out/page-$n.png >/dev/null 2>&1; do n=$((n+1)); done"
    ].join("\n");
    return inScratch("mercbot-preview-", async (out) => {
      const source = await givenIn(place, virtualPath, out);
      await sandboxOutput(env, dirs, ["/usr/bin/sh", "-c", script, "preview", source], { out, readOnly: READ_ONLY, timeout: 90000 });
      const pages = [];
      for (let n = 1; n <= PREVIEW_PAGES; n += 1) {
        const page = await withOutput(out, `page-${n}.png`, OUTPUT_BYTES.page, (_at, handle) => handle.readFile());
        if (!page) break;
        pages.push(page);
      }
      const more = await fs.access(path.join(out, `page-${PREVIEW_PAGES + 1}.png`)).then(() => true, () => false);
      return { pages, more };
    });
  }

  /**
   * A document's text for the bot to read: Word-like files, spreadsheets (a summary of
   * the sheets, then the first sheet), presentations (slide text) and PDFs, read in the sandbox.
   */
  async function textOf(place, virtualPath) {
    const ext = path.extname(virtualPath).slice(1).toLowerCase();
    const script = {
      word: `${cli("word")} text "$1"`,
      sheet: `${cli("sheet")} info "$1"; echo; ${cli("sheet")} cat "$1"`,
      slides: `${cli("slides")} convert "$1" /out/text.txt >/dev/null && cat /out/text.txt`,
      pdf: `${cli("pdf")} text "$1"`
    }[READS[ext]];
    if (!script || !await available()) return null;
    const dirs = await store.sandboxFolders(place, { reading: true });
    return inScratch("mercbot-read-", async (out) =>
      sandboxOutput(env, dirs, ["/usr/bin/sh", "-c", script, "read", await givenIn(place, virtualPath, out)], { out, readOnly: READ_ONLY, timeout: 60000 }));
  }

  /**
   * A chart as a picture: drawn on a blank slide by the slides app, in the sandbox,
   * and saved as a PNG at `virtualPath` in the bot's folders.
   */
  async function chartImage(place, chart, virtualPath) {
    if (!await available()) throw new Error("The office apps aren't available on this server.");
    const dirs = await store.sandboxFolders(place);
    const target = await store.resolve(place, virtualPath);
    if (!target) throw new Error("Charts go in /files/chat, /files/bot or /files/shared.");
    // Its folder made through the folders opened and checked (store.openFolder), never where a link swapped in leads.
    await (await store.openFolder(place, path.posix.dirname(virtualPath))).close();
    const commands = chartCommands(chart);
    const deck = cli("slides");
    const script = `${deck} run --cmd "$2" --cmd "$3" --cmd "$4" --cmd "$5" --save /out/chart.deckcraft >/dev/null` +
      ` && ${deck} render /out/chart.deckcraft --scale 1.5 "$1" >/dev/null`;
    await inScratch("mercbot-chart-", (out) =>
      sandboxOutput(env, dirs, ["/usr/bin/sh", "-c", script, "chart", virtualPath, ...commands], { out, timeout: 90000 }));
    return virtualPath;
  }

  /**
   * A web page made into a PDF by the documents app, in the sandbox (no network, so it loads nothing from outside), at
   * `target`, a file of this server's: an app's document of a record (D-140). Throws when the apps aren't here.
   */
  async function htmlToPdf(place, html, target) {
    // A refusal in words, with its status, so an app's script is told it as it is (the apps' hostRefusal.js).
    if (!await available()) {
      throw new AppError(503, "Documents can't be made on this server: its office apps aren't installed.", { code: "files_office_apps_missing" });
    }
    const dirs = await store.sandboxFolders(place, { reading: true });
    await inScratch("mercbot-document-", async (out) => {
      await fs.writeFile(path.join(out, "document.html"), html);
      const script = `${cli("word")} convert /out/document.html /out/document.pdf >/dev/null`;
      await sandboxOutput(env, dirs, ["/usr/bin/sh", "-c", script, "document"], { out, readOnly: READ_ONLY, timeout: 90000 });
      const made = await withOutput(out, "document.pdf", OUTPUT_BYTES.document, (at) => fs.copyFile(at, target).then(() => true));
      if (!made) throw new Error("The document couldn't be made.");
    });
  }

  /**
   * A voice memo: the text spoken by Piper, in the sandbox, into a WAV at
   * `virtualPath`, with its length and a 40-bar waveform for the chat's audio bubble.
   */
  async function voiceMemo(place, text, virtualPath) {
    const piper = path.join(toolsDir(env), "piper");
    if (!existsSync(path.join(piper, "piper")) || !shellAvailable(env)) throw new Error("Voice memos aren't installed on this server.");
    const dirs = await store.sandboxFolders(place);
    const target = await store.resolve(place, virtualPath);
    if (!target) throw new Error("Voice memos go in /files/chat.");
    // Its folder made through the folders opened and checked (store.openFolder), never where a link swapped in leads.
    await (await store.openFolder(place, path.posix.dirname(virtualPath))).close();
    const box = await gvisorProcess({
      runtimeEnv: env,
      dirs,
      args: [
        "/opt/piper/piper", "--model", "/opt/piper/voice.onnx",
        "--output_file", virtualPath, "--espeak_data", "/opt/piper/espeak-ng-data"
      ],
      cwd: "/opt/piper",
      // Piper's model runtime starts a thread for each of the server's cores, and glibc gives each its own 64 MB
      // reserve of addresses: on a server with many cores (32 here) that alone passes the sandbox's 2 GB per process
      // (shell.js LIMITS.processMemory) and the model can't load. Two reserves shared by all its threads are enough.
      env: ["HOME=/tmp", "LD_LIBRARY_PATH=/opt/piper", "MALLOC_ARENA_MAX=2"],
      mounts: [{ source: piper, destination: "/opt/piper", readonly: true, exec: true }]
    });
    try {
      await new Promise((resolve, reject) => {
        const child = spawn(box.command, box.args, { env: box.env, stdio: ["pipe", "ignore", "ignore"] });
        const timer = setTimeout(() => child.kill("SIGKILL"), 120000);
        child.once("error", reject);
        child.once("exit", (code) => {
          clearTimeout(timer);
          if (code === 0) resolve();
          else reject(new Error("The voice memo couldn't be made."));
        });
        child.stdin.end(String(text));
      });
    } finally {
      await box.stop();
    }
    // Read as opened and checked, never by its path: a bot's command in the chat could have swapped a link in for it while
    // Piper ran (to the server's own files, or a device that never ends).
    const { bytes: wav } = await store.readBytes(place, virtualPath, { most: OUTPUT_BYTES.memo });
    if (!wav || wav.length < 44) throw new Error("The voice memo couldn't be made.");
    const rate = wav.readUInt32LE(24);
    const samples = new Int16Array(wav.buffer, wav.byteOffset + 44, Math.floor((wav.length - 44) / 2));
    const bars = 40;
    const step = Math.max(1, Math.floor(samples.length / bars));
    const peaks = Array.from({ length: bars }, (_, bar) => {
      let peak = 0;
      for (let index = bar * step; index < Math.min(samples.length, (bar + 1) * step); index += 1) {
        peak = Math.max(peak, Math.abs(samples[index]));
      }
      return peak;
    });
    const top = Math.max(1, ...peaks);
    return {
      path: virtualPath,
      seconds: Math.round((samples.length / rate) * 10) / 10,
      waveform: peaks.map((peak) => Math.round((peak / top) * 100) / 100)
    };
  }

  return Object.freeze({
    available,
    session,
    pagesOf,
    textOf,
    chartImage,
    htmlToPdf,
    voiceMemo
  });
}
