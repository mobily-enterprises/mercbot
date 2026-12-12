import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// A record's files (D-130) through the data gate's update and updateMany (manyRecords.js, D-223), on the test database
// and a real file store: a file a change clears goes from Database files once the change is in, in a caller's
// transaction once that commits (gate.withTransaction); a change that doesn't go in leaves every file where it was, and
// a file attached (attachFile) for a change that is undone goes. A draft's practice copy holds the live records' files,
// so its changes remove none; and before Database files is ready (a server starting) a change goes in and its old file
// stays, the log saying so.

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);

/** A home with a graphics table (a title, a picture and a source file), its gate on a real file store, and two posters with both files. */
async function postersWithFiles(context, slug) {
  const home = await appsHome(context, { slug });
  const dir = await tempFolder(context, "mercbot-many-files-");
  const store = fileStoreIn(dir);
  const { registry, gate, apps, practices } = appsParts(home, { recordFiles: {
    write: store.writeRecordFile,
    remove: store.removeRecordFile,
    real: async (homeId, virtualPath) => (await store.existingFile(store.homePlace(homeId), virtualPath)).real
  } });
  const person = { type: "person", id: String(home.userId), name: "Tester" };
  const ctx = home.ctx(person, { kind: "data" });
  const graphics = await registry.createTable(person, {
    key: "graphics",
    fields: [{ key: "title", type: "text" }, { key: "picture", type: "image" }, { key: "source", type: "file" }]
  }, home.options);
  const idOf = (key) => graphics.fields.find((field) => field.key === key).id;
  const upload = async (name, bytes) => {
    await writeFile(path.join(dir, name), bytes);
    return { source: path.join(dir, name), name, type: "application/octet-stream" };
  };
  const posters = [];
  for (const title of ["Poster", "Flyer"]) {
    const record = await gate.create(ctx, "graphics", { title });
    await gate.attachFile(ctx, "graphics", record.id, "picture", await upload(`${title}.png`, PNG));
    const attached = await gate.attachFile(ctx, "graphics", record.id, "source", await upload(`${title}.psd`, "layers"));
    posters.push({ id: record.id, picture: attached[idOf("picture")].path, source: attached[idOf("source")].path });
  }
  const exists = (virtualPath) => store.existingFile(store.homePlace(home.workspaceId), virtualPath).then(() => true, () => false);
  /** Whether each of `paths` is still in Database files. */
  const present = (paths) => Promise.all(paths.map(exists));
  return { home, gate, apps, practices, person, ctx, idOf, posters, present, upload };
}

test("updateMany removes the files its changes cleared once they're in, and keeps the others", async (context) => {
  const { gate, ctx, idOf, posters: [poster, flyer], present } = await postersWithFiles(context, "apps-many-files");
  await gate.updateMany(ctx, "graphics", [{ id: poster.id, values: { picture: null } }, { id: flyer.id, values: { source: null } }]);
  assert.deepEqual(await present([poster.picture, poster.source, flyer.picture, flyer.source]), [false, true, true, false]);
  assert.deepEqual(
    [(await gate.get(ctx, "graphics", poster.id))[idOf("picture")], (await gate.get(ctx, "graphics", flyer.id))[idOf("source")]],
    [null, null]
  );
});

test("an updateMany refused for a record that isn't there leaves every file", async (context) => {
  const { gate, ctx, posters: [poster, flyer], present } = await postersWithFiles(context, "apps-many-files-missing");
  await assert.rejects(
    gate.updateMany(ctx, "graphics", [{ id: poster.id, values: { picture: null } }, { id: flyer.id, values: { source: null } }, { id: "999999999", values: { title: "Ghost" } }]),
    { statusCode: 404, code: "apps_record_not_found", message: "That record doesn't exist." }
  );
  assert.deepEqual(await present([poster.picture, poster.source, flyer.picture, flyer.source]), [true, true, true, true]);
});

test("an updateMany in a caller's transaction that is then undone leaves every file", async (context) => {
  const { gate, ctx, idOf, posters: [poster, flyer], present } = await postersWithFiles(context, "apps-many-files-undone");
  await assert.rejects(
    gate.withTransaction(ctx, async (txOptions) => {
      await gate.updateMany({ ...ctx, txOptions }, "graphics", [{ id: poster.id, values: { picture: null } }, { id: flyer.id, values: { source: null } }]);
      throw new Error("the caller's run failed after the change");
    }),
    { message: "the caller's run failed after the change" }
  );
  assert.deepEqual(await present([poster.picture, poster.source, flyer.picture, flyer.source]), [true, true, true, true]);
  assert.deepEqual(
    [(await gate.get(ctx, "graphics", poster.id))[idOf("picture")].path, (await gate.get(ctx, "graphics", flyer.id))[idOf("source")].path],
    [poster.picture, flyer.source],
    "the records still hold them"
  );
});

test("an updateMany in a caller's transaction removes the files it cleared once that commits", async (context) => {
  const { gate, ctx, posters: [poster, flyer], present } = await postersWithFiles(context, "apps-many-files-committed");
  const inside = await gate.withTransaction(ctx, async (txOptions) => {
    await gate.updateMany({ ...ctx, txOptions }, "graphics", [{ id: poster.id, values: { picture: null } }, { id: flyer.id, values: { source: null } }]);
    return present([poster.picture, flyer.source]);
  });
  assert.deepEqual(inside, [true, true], "kept until the transaction commits");
  assert.deepEqual(await present([poster.picture, poster.source, flyer.picture, flyer.source]), [false, true, true, false]);
});

test("an update in a caller's transaction removes the file it cleared once that commits", async (context) => {
  const { gate, ctx, posters: [poster, flyer], present } = await postersWithFiles(context, "apps-one-file-committed");
  const inside = await gate.withTransaction(ctx, async (txOptions) => {
    await gate.update(ctx, "graphics", poster.id, { picture: null }, { txOptions });
    return present([poster.picture]);
  });
  assert.deepEqual(inside, [true], "kept until the transaction commits");
  assert.deepEqual(await present([poster.picture, poster.source, flyer.picture, flyer.source]), [false, true, true, true]);
});

test("an update in a caller's transaction that is then undone leaves its file", async (context) => {
  const { gate, ctx, idOf, posters: [poster], present } = await postersWithFiles(context, "apps-one-file-undone");
  await assert.rejects(
    gate.withTransaction(ctx, async (txOptions) => {
      await gate.update(ctx, "graphics", poster.id, { picture: null }, { txOptions });
      throw new Error("the caller's run failed after the change");
    }),
    { message: "the caller's run failed after the change" }
  );
  assert.deepEqual(await present([poster.picture]), [true]);
  assert.equal((await gate.get(ctx, "graphics", poster.id))[idOf("picture")].path, poster.picture, "the record still holds it");
});

test("a file attached in a caller's transaction that is then undone is removed, and the record keeps the one it had", async (context) => {
  const { gate, ctx, idOf, posters: [poster], present, upload } = await postersWithFiles(context, "apps-attach-undone");
  let attached = null;
  await assert.rejects(
    gate.withTransaction(ctx, async (txOptions) => {
      attached = (await gate.attachFile({ ...ctx, txOptions }, "graphics", poster.id, "picture", await upload("New.png", PNG)))[idOf("picture")].path;
      throw new Error("the caller's run failed after the attach");
    }),
    { message: "the caller's run failed after the attach" }
  );
  assert.deepEqual(await present([attached, poster.picture]), [false, true]);
  assert.equal((await gate.get(ctx, "graphics", poster.id))[idOf("picture")].path, poster.picture);
});

test("a draft's practice copy clearing a picture leaves the live record's file in Database files", async (context) => {
  const { home, gate, apps, practices, person, ctx, idOf, posters: [poster, flyer], present } = await postersWithFiles(context, "apps-files-practice");
  await apps.createApp(person, { name: "Studio" }, home.options);
  const definition = { home: "main", screens: { main: { content: [{ type: "text", value: "Studio" }] } } };
  assert.deepEqual((await apps.saveDraft(person, "studio", definition, "v1", home.options)).errors, []);
  const app = await apps.find("studio", home.options);
  const practice = await practices.of(app, app.draftVersionId, home.options);
  const trying = { ...ctx, practice };
  await gate.update(trying, "graphics", poster.id, { picture: null });
  await gate.updateMany(trying, "graphics", [{ id: flyer.id, values: { source: null } }]);
  assert.equal((await gate.get(trying, "graphics", poster.id))[idOf("picture")], null, "the practice copy's picture is cleared");
  assert.deepEqual(await present([poster.picture, flyer.source]), [true, true]);
  assert.equal((await gate.get(ctx, "graphics", poster.id))[idOf("picture")].path, poster.picture, "the live record still holds it");
});

test("a change that clears a file while Database files is still starting goes in, and the file stays", async (context) => {
  const { home, ctx, idOf, posters: [poster], present } = await postersWithFiles(context, "apps-files-starting");
  const warned = context.mock.method(console, "warn", () => {});
  // The same home's gate before the files feature plugs in, as a server starting has it.
  const { gate: starting } = appsParts(home, { recordFiles: null });
  const changed = await starting.update(ctx, "graphics", poster.id, { picture: null });
  assert.equal(changed[idOf("picture")], null);
  assert.deepEqual(await present([poster.picture]), [true]);
  assert.deepEqual(warned.mock.calls.map((call) => call.arguments), [["1 record file stays in Database files, which wasn't ready to remove it yet."]]);
});
