// One of the bot's files as its tools' fileAt opens it (botTools.js, files.store.openFile): opened, and the open file
// checked, so what is read or copied is that file, never its path again, which a bot's command could swap for a link
// meanwhile (fileStore.js openFoundIn).

/**
 * `work` given one of the bot's files as fileAt opened it, its handle closed once the work is done (a test's fileAt may
 * answer one without a handle).
 */
export async function fileWith(fileAt, wanted, work) {
  const file = await fileAt(wanted);
  try {
    return await work(file);
  } finally {
    await file?.handle?.close();
  }
}

/** At most `most` bytes of an open file, from its start. */
export async function bytesUpTo(handle, most) {
  const chunks = [];
  let size = 0;
  for await (const chunk of handle.createReadStream({ start: 0, end: most - 1, autoClose: false })) {
    chunks.push(chunk);
    size += chunk.length;
  }
  return Buffer.concat(chunks, size);
}
