import fs from "node:fs/promises";

/**
 * A file store stand-in's reads, made from its `existingFile`: each file opened by the path `existingFile` answers, as
 * the real store opens what it found (fileStore.js openFoundIn), without the real store's check of where the opened file
 * is (filesRoutesServing.test.js holds the store to that). A file `existingFile` says is over `most` bytes is never
 * opened.
 * @param {(place: object, virtualPath: string, how?: object) => Promise<{ real: string, stat?: { size: number } }>} existingFile
 */
export function fileReads(existingFile) {
  async function openFound(_place, file, { writing = false } = {}) {
    const handle = await fs.open(file.real, writing ? "r+" : "r");
    return { ...file, handle, stat: await handle.stat() };
  }
  async function readFound(place, file, { most = Infinity } = {}) {
    if (file.stat && file.stat.size > most) return { bytes: null, size: file.stat.size };
    const { handle } = await openFound(place, file);
    try {
      const bytes = await handle.readFile();
      return { bytes: bytes.length > most ? null : bytes, size: bytes.length };
    } finally {
      await handle.close();
    }
  }
  const openFile = async (place, virtualPath, how) => openFound(place, await existingFile(place, virtualPath, how), how);
  async function withFile(place, virtualPath, work, how) {
    const file = await openFile(place, virtualPath, how);
    try {
      return await work(file);
    } finally {
      await file.handle.close();
    }
  }
  return {
    existingFile,
    openFound,
    openFile,
    withFile,
    readFound,
    readBytes: async (place, virtualPath, how) => readFound(place, await existingFile(place, virtualPath), how)
  };
}
