import { readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";

const brotli = promisify(brotliCompress);
const gzipped = promisify(gzip);

// The built files worth compressing: text and WebAssembly. Fonts (woff2) and pictures are compressed already.
const COMPRESSIBLE = /\.(?:js|mjs|css|svg|json|webmanifest|html|wasm|map|txt)$/u;
// Below this, a compressed copy saves less than its own headers cost.
const SMALLEST = 1024;

/**
 * Writes `file`.br and `file`.gz beside it, each only where it is smaller than the file, at the strongest settings,
 * since a build compresses each file once and every page load sends it. Returns their sizes, 0 for one not written.
 * @param {string} file
 */
export async function precompressFile(file) {
  const source = await readFile(file);
  const [br, gz] = await Promise.all([
    brotli(source, {
      params: {
        [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
        [constants.BROTLI_PARAM_SIZE_HINT]: source.length
      }
    }),
    gzipped(source, { level: constants.Z_BEST_COMPRESSION })
  ]);
  const written = { raw: source.length, br: 0, gz: 0 };
  if (br.length < source.length) {
    await writeFile(`${file}.br`, br);
    written.br = br.length;
  }
  if (gz.length < source.length) {
    await writeFile(`${file}.gz`, gz);
    written.gz = gz.length;
  }
  return written;
}

/** Whether a built file is one precompressBuild compresses: a kind worth it, of a kilobyte or more. */
export function compressible(fileName, size) {
  return COMPRESSIBLE.test(fileName) && size >= SMALLEST;
}

/**
 * Vite's build writes a Brotli and a gzip copy beside each built file worth it (compressible): its hashed files in
 * assets/ and the files at the site's root (the service worker, the manifest, the offline page), which the server sends
 * a browser that accepts one (server.js, fastify-static's preCompressed), so a page load transfers each file compressed
 * with no compressing per request. It runs after every other plugin has written its files (the service worker's release
 * is written in then, workerRelease.js), so each copy is of the file as served. The page itself (index.html) is sent
 * from memory, compressed as the server reads it.
 */
export function precompressBuild() {
  return {
    name: "mercbot-precompress",
    apply: "build",
    writeBundle: {
      order: "post",
      sequential: true,
      async handler(options) {
        const names = (await readdir(options.dir, { recursive: true })).map((name) => name.split(path.sep).join("/"));
        const sized = await Promise.all(names.map(async (name) => [name, await stat(path.join(options.dir, name))]));
        const files = sized.filter(([name, info]) => info.isFile() && compressible(name, info.size)).map(([name]) => name);
        await Promise.all(files.map((name) => precompressFile(path.join(options.dir, name))));
      }
    }
  };
}
