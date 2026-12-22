import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { formulaRecord, showValue } from "@local/apps/shared";
import { phoneView } from "../../packages/apps/src/server/phoneView.js";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// A file or picture field that holds several (D-334): a job's photos, a claim's receipts. Each file goes onto the list
// under the record's lock, so two added at once both stay, up to 20; a change keeps the files it names from the list the
// record holds (by their place, never a new one) and removes only those that leave it, as updateMany does; a record's
// file served or read as text is its first. A record made before the field, and a field without `multiple` (every one
// saved before it), behave as they always have.

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);

/** A home with jobs (a title and one cover picture) made before its list fields, on a gate with a real file store. */
async function jobs(context, slug) {
  const home = await appsHome(context, { slug });
  const dir = await tempFolder(context, "mercbot-multi-files-");
  const store = fileStoreIn(dir);
  const { registry, gate } = appsParts(home, { recordFiles: {
    write: store.writeRecordFile,
    remove: store.removeRecordFile,
    real: async (homeId, virtualPath) => (await store.existingFile(store.homePlace(homeId), virtualPath)).real
  } });
  const person = { type: "person", id: String(home.userId), name: "Tester" };
  const ctx = home.ctx(person, { kind: "data" });
  await registry.createTable(person, { key: "jobs", fields: [{ key: "title", type: "text" }, { key: "cover", type: "image" }] }, home.options);
  const older = await gate.create(ctx, "jobs", { title: "Made before the lists" });
  await registry.addField(person, "jobs", { key: "photos", type: "image", multiple: true }, home.options);
  await registry.addField(person, "jobs", { key: "receipts", type: "file", multiple: true }, home.options);
  const table = (await registry.loadTables(home.options)).find((entry) => entry.key === "jobs");
  const idOf = (key) => table.fields.find((field) => field.key === key).id;
  const upload = async (name, bytes = PNG) => {
    await writeFile(path.join(dir, name), bytes);
    return { source: path.join(dir, name), name, type: "application/octet-stream" };
  };
  const exists = (virtualPath) => store.existingFile(store.homePlace(home.workspaceId), virtualPath).then(() => true, () => false);
  const present = (paths) => Promise.all(paths.map(exists));
  const listOf = async (id, key) => (await gate.get(ctx, "jobs", id))[idOf(key)];
  return { home, registry, gate, person, ctx, table, older, idOf, upload, present, listOf };
}

test("a file or picture field with multiple keeps a list of files, each added onto it", async (context) => {
  const { gate, ctx, idOf, upload, present } = await jobs(context, "apps-multi-files");
  const job = await gate.create(ctx, "jobs", { title: "Kitchen" });
  await gate.attachFile(ctx, "jobs", job.id, "photos", await upload("before.png"));
  const after = await gate.attachFile(ctx, "jobs", job.id, "photos", await upload("before.png"));
  const at = `/files/db/tables/jobs/${job.id}/photos`;
  assert.deepEqual(after[idOf("photos")], [
    { path: `${at}/before.png`, name: "before.png", size: PNG.length, type: "image/png" },
    { path: `${at}/before (2).png`, name: "before (2).png", size: PNG.length, type: "image/png" }
  ]);
  assert.deepEqual(await present([`${at}/before.png`, `${at}/before (2).png`]), [true, true]);
});

test("files added to one record at once all stay on its list", async (context) => {
  const { gate, ctx, upload, listOf } = await jobs(context, "apps-multi-files-together");
  const job = await gate.create(ctx, "jobs", { title: "Bathroom" });
  const uploads = await Promise.all(["a", "b", "c", "d", "e"].map((name) => upload(`${name}.pdf`, name)));
  await Promise.all(uploads.map((file) => gate.attachFile(ctx, "jobs", job.id, "receipts", file)));
  assert.deepEqual((await listOf(job.id, "receipts")).map((file) => file.name).sort(), ["a.pdf", "b.pdf", "c.pdf", "d.pdf", "e.pdf"]);
});

test("a field holds at most 20 files, and the one refused leaves nothing in Database files", async (context) => {
  const { gate, ctx, upload, present, listOf } = await jobs(context, "apps-multi-files-limit");
  const job = await gate.create(ctx, "jobs", { title: "Loft" });
  for (let index = 1; index <= 20; index += 1) await gate.attachFile(ctx, "jobs", job.id, "receipts", await upload(`r${index}.pdf`, "receipt"));
  await assert.rejects(
    gate.attachFile(ctx, "jobs", job.id, "receipts", await upload("r21.pdf", "receipt")),
    { statusCode: 400, code: "apps_value_files_too_many", message: "Receipts: at most 20 files." }
  );
  assert.equal((await listOf(job.id, "receipts")).length, 20);
  assert.deepEqual(await present([`/files/db/tables/jobs/${job.id}/receipts/r21.pdf`]), [false]);
});

test("a change keeps the files it names from the record's list and removes only those that leave it", async (context) => {
  const { gate, ctx, idOf, upload, present, listOf } = await jobs(context, "apps-multi-files-keep");
  const job = await gate.create(ctx, "jobs", { title: "Garden" });
  for (const name of ["one.png", "two.png", "three.png"]) await gate.attachFile(ctx, "jobs", job.id, "photos", await upload(name));
  const [one, two, three] = await listOf(job.id, "photos");
  // As a form sends it back: the files it keeps, as it read them, in their new order.
  const changed = await gate.update(ctx, "jobs", job.id, { photos: [three, { ...one, name: "renamed.png", size: 1 }] });
  assert.deepEqual(changed[idOf("photos")], [three, one], "each kept file as the record held it, whatever else was sent");
  assert.deepEqual(await present([one.path, two.path, three.path]), [true, false, true]);
  await gate.update(ctx, "jobs", job.id, { photos: null });
  assert.deepEqual(await present([one.path, three.path]), [false, false]);
  assert.equal(await listOf(job.id, "photos"), null);
});

test("nobody puts a file on a list by naming its place", async (context) => {
  const { gate, ctx, upload, listOf } = await jobs(context, "apps-multi-files-paths");
  const job = await gate.create(ctx, "jobs", { title: "Shed" });
  const other = await gate.create(ctx, "jobs", { title: "Other" });
  await gate.attachFile(ctx, "jobs", job.id, "photos", await upload("mine.png"));
  const [mine] = await listOf(job.id, "photos");
  const refusal = { statusCode: 400, code: "apps_value_file_from_upload", message: "Photos: add a file by uploading it, or a bot passing one it has." };
  await assert.rejects(gate.update(ctx, "jobs", job.id, { photos: [mine, { path: "/files/shared/secret.png", name: "x.png" }] }), refusal);
  await assert.rejects(gate.update(ctx, "jobs", other.id, { photos: [mine] }), refusal, "another record's file");
  await assert.rejects(gate.update(ctx, "jobs", job.id, { photos: ["/files/shared/secret.png"] }), refusal, "a bare path");
  await assert.rejects(gate.create(ctx, "jobs", { title: "Sneaky", photos: [mine] }), refusal, "a new record holds none yet");
  await assert.rejects(gate.createMany(ctx, "jobs", [{ title: "Sneaky", photos: [mine] }]), refusal);
  assert.deepEqual(await listOf(job.id, "photos"), [mine]);
});

test("updateMany keeps the files each change names and removes only those that leave", async (context) => {
  const { gate, ctx, upload, present, listOf } = await jobs(context, "apps-multi-files-many");
  const kept = [];
  const gone = [];
  const ids = [];
  for (const title of ["Hall", "Porch"]) {
    const job = await gate.create(ctx, "jobs", { title });
    await gate.attachFile(ctx, "jobs", job.id, "receipts", await upload(`${title}-1.pdf`, "one"));
    await gate.attachFile(ctx, "jobs", job.id, "receipts", await upload(`${title}-2.pdf`, "two"));
    const [first, second] = await listOf(job.id, "receipts");
    ids.push(job.id);
    kept.push(first);
    gone.push(second);
  }
  await gate.updateMany(ctx, "jobs", ids.map((id, index) => ({ id, values: { receipts: [kept[index]] } })));
  assert.deepEqual(await present([...kept, ...gone].map((file) => file.path)), [true, true, false, false]);
  assert.deepEqual([await listOf(ids[0], "receipts"), await listOf(ids[1], "receipts")], [[kept[0]], [kept[1]]]);
  await assert.rejects(
    gate.updateMany(ctx, "jobs", [{ id: ids[0], values: { receipts: [kept[1]] } }]),
    { code: "apps_value_file_from_upload" },
    "another record's file"
  );
});

test("updateMany over a table with a list of files sends as many statements for 3 records as for 200", async (context) => {
  const { home, gate, ctx } = await jobs(context, "apps-multi-files-counts");
  const made = [];
  for (const start of [0, 100]) made.push(...(await gate.createMany(ctx, "jobs", Array.from({ length: 100 }, (_, index) => ({ title: `Job ${start + index}` })))));
  const change = (records) => records.map((record) => ({ id: record.id, values: { title: `${record.id} again`, receipts: null } }));
  const few = await queriesDuring(home.knex, () => gate.updateMany(ctx, "jobs", change(made.slice(0, 3)), { most: 200 }));
  const many = await queriesDuring(home.knex, () => gate.updateMany(ctx, "jobs", change(made), { most: 200 }));
  assert.equal(many, few);
});

test("a record's file served or read as text is its list's first", async (context) => {
  const { gate, ctx, upload } = await jobs(context, "apps-multi-files-first");
  const job = await gate.create(ctx, "jobs", { title: "Notes" });
  await gate.attachFile(ctx, "jobs", job.id, "receipts", await upload("first.txt", "the first"));
  await gate.attachFile(ctx, "jobs", job.id, "receipts", await upload("second.txt", "the second"));
  const served = await gate.recordFile(ctx, "jobs", job.id, "receipts");
  assert.deepEqual([served.name, await readFile(served.real, "utf8")], ["first.txt", "the first"]);
  assert.deepEqual(await gate.recordFileText(ctx, "jobs", job.id, "receipts", { max: 100 }), { name: "first.txt", text: "the first", more: false });
});

test("formulas see a list of files as their names, and it shows as them together", async (context) => {
  const { gate, ctx, table, idOf, upload } = await jobs(context, "apps-multi-files-formulas");
  const job = await gate.create(ctx, "jobs", { title: "Deck" });
  await gate.attachFile(ctx, "jobs", job.id, "photos", await upload("left.png"));
  const record = await gate.attachFile(ctx, "jobs", job.id, "photos", await upload("right.png"));
  const field = table.fields.find((entry) => entry.key === "photos");
  assert.deepEqual(formulaRecord(table, { id: job.id, photos: record[idOf("photos")] }).photos, ["left.png", "right.png"]);
  assert.equal(showValue(field, record[idOf("photos")]), "left.png, right.png");
  assert.deepEqual(formulaRecord(table, { id: "1" }).photos, [], "none yet");
});

test("a record made before the list reads it as empty and takes files, and a field without multiple keeps one file", async (context) => {
  const { gate, ctx, older, idOf, upload, present, listOf } = await jobs(context, "apps-multi-files-older");
  assert.equal(await listOf(older.id, "photos"), null);
  const added = await gate.attachFile(ctx, "jobs", older.id, "photos", await upload("late.png"));
  assert.deepEqual(added[idOf("photos")].map((file) => file.name), ["late.png"]);
  const first = (await gate.attachFile(ctx, "jobs", older.id, "cover", await upload("cover.png")))[idOf("cover")];
  const second = (await gate.attachFile(ctx, "jobs", older.id, "cover", await upload("cover-2.png")))[idOf("cover")];
  assert.equal(second.name, "cover-2.png", "a single field's file is replaced, not added to");
  assert.deepEqual(await present([first.path, second.path]), [false, true]);
  await assert.rejects(gate.update(ctx, "jobs", older.id, { cover: [second] }), { code: "apps_value_file_from_upload" }, "a single field takes no list");
});

test("a field holding several files is kept so, and only a person, link, file or picture field holds several", async (context) => {
  const { home, registry, person, table } = await jobs(context, "apps-multi-files-registry");
  assert.deepEqual(table.fields.find((field) => field.key === "photos").options, { multiple: true });
  assert.deepEqual(table.fields.find((field) => field.key === "cover").options, {}, "a field saved without it");
  await assert.rejects(
    registry.addField(person, "jobs", { key: "notes", type: "text", multiple: true }, home.options),
    { code: "apps_field_multiple_invalid", message: "A text field can't hold several: only person, link, file, and image fields can." }
  );
});

test("a phone shows a form's file fields holding several as adding several files", () => {
  assert.deepEqual(phoneView([{ form: "new jobs", fields: ["title", "photos"], files: ["photos"] }], null).parts, [
    'form "new jobs", photos adding several files, each listed with Remove'
  ]);
});
