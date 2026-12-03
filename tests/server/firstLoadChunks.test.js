import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { build, resolveConfig } from "vite";

// What a page's first load fetches as the client's build chunks it (vite.config.mjs, server/lib/firstLoadChunks.js), on
// a stand-in app laid out as Mercbot's is: an entry importing Vue, its router, Vuetify components, a library, a JSKIT
// package and modules of its own, and waiting for its boot module (as JSKIT's bootstrap does); and pages it loads later,
// each also using some of what the entry imports. Left to itself the build splits what the entry imports into a file
// per set of pages sharing it; every page loads all of them anyway.
const LIBRARIES = ["vue", "vue-router", "vuetify", "socket.io-client", "@jskit-ai/kernel"];
const LIBRARY_FILES = ["vue/index.js", "vue-router/index.js", "vuetify/VBtn.js", "vuetify/VList.js", "vuetify/VDialog.js", "socket.io-client/index.js", "@jskit-ai/kernel/index.js"];
const use = (file, name) => `import { ${name} } from "${file}"; console.log(${name});`;
const exportOf = (file) => `x${file.replace(/\W/gu, "")}`;

function standInApp() {
  const files = {
    "index.html": '<script type="module" src="/src/main.js"></script>',
    "src/main.js": [
      ...LIBRARY_FILES.map((file) => use(`/node_modules/${file}`, exportOf(file))),
      use("./theme.js", "theme"),
      use("./shellUi.js", "shellUi"),
      use("./error.js", "error"),
      "const boot = await import('./boot.js');",
      "console.log(boot, [() => import('./home.js'), () => import('./help.js')]);"
    ].join("\n"),
    "src/boot.js": [use("/node_modules/@jskit-ai/kernel/index.js", exportOf("@jskit-ai/kernel/index.js")), use("./error.js", "error"), "export const booted = 1;"].join("\n"),
    "src/home.js": [use("/node_modules/vuetify/VDialog.js", exportOf("vuetify/VDialog.js")), use("./shellUi.js", "shellUi"), "export const dialog = () => import('./dialog.js');"].join("\n"),
    "src/dialog.js": [use("/node_modules/vuetify/VList.js", exportOf("vuetify/VList.js")), use("./theme.js", "theme")].join("\n"),
    "src/help.js": [use("/node_modules/vuetify/VBtn.js", exportOf("vuetify/VBtn.js")), use("/node_modules/vue-router/index.js", exportOf("vue-router/index.js")), use("./error.js", "error")].join("\n"),
    "src/theme.js": `${use("/node_modules/vuetify/VBtn.js", exportOf("vuetify/VBtn.js"))} export const theme = "theme";`,
    "src/shellUi.js": 'export const shellUi = "shellUi";',
    "src/error.js": 'export const error = "error";'
  };
  for (const name of LIBRARIES) files[`node_modules/${name}/package.json`] = JSON.stringify({ name, type: "module" });
  for (const file of LIBRARY_FILES) {
    files[`node_modules/${file}`] = file.startsWith("vue/")
      ? `export const ${exportOf(file)} = "${file}";`
      : `${use("/node_modules/vue/index.js", exportOf("vue/index.js"))} export const ${exportOf(file)} = "${file}";`;
  }
  return files;
}

/** The built files the stand-in's page fetches as it loads (its scripts, preloads and styles), by chunk name. */
async function firstLoadFiles(codeSplitting) {
  const root = await mkdtemp(path.join(tmpdir(), "mercbot-first-load-"));
  try {
    for (const [file, source] of Object.entries(standInApp())) {
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await writeFile(path.join(root, file), source);
    }
    const [{ output }] = [await build({
      root,
      configFile: false,
      logLevel: "silent",
      build: { write: false, rolldownOptions: { output: { codeSplitting } } }
    })].flat();
    const page = output.find((file) => file.fileName === "index.html").source;
    const loaded = [...page.matchAll(/(?:src|href)="\/(assets\/[^"]+\.js)"/gu)].map(([, fileName]) => fileName);
    return loaded.map((fileName) => output.find((file) => file.fileName === fileName).name).sort();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("a page's first load fetches one file each for Vue, Vuetify, the other libraries, JSKIT and Mercbot's own, however its pages share them", async () => {
  const config = await resolveConfig({ logLevel: "silent" }, "build");
  assert.deepEqual(await firstLoadFiles(config.build.rolldownOptions.output.codeSplitting), [
    "first-load",
    "first-load-jskit",
    "first-load-libs",
    "first-load-vue",
    "first-load-vuetify"
  ]);
});
