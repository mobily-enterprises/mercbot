import { mkdtemp, open, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isFileField } from "../shared/formulas.js";
import { isMultiple, valuesIn } from "../shared/multiple.js";
import { addedOnto } from "./heldFiles.js";
import { fence, refuse } from "./visitorAccess.js";
import { GateError, STORED_FILE } from "./validate.js";
import { isWorded } from "./hostRefusal.js";

/** The pictures an image field takes, by the start of their bytes. */
export function pictureKind(head) {
  const bytes = Buffer.from(head || []);
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.subarray(0, 4).toString("latin1") === "GIF8") return "image/gif";
  if (bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

/** The picture a file is, by the start of its bytes (pictureKind), or null. */
export async function pictureKindOf(source) {
  const handle = await open(source, "r");
  const head = Buffer.alloc(16);
  await handle.read(head, 0, 16, 0).finally(() => handle.close());
  return pictureKind(head);
}

// Files read as they are, as text (D-143): the rest go to the office apps.
const PLAIN_TEXT = /\.(?:txt|text|md|markdown|csv)$/iu;

/** A table's live file or picture field, by its id or key, or undefined. */
const fileFieldOf = (table, fieldName) =>
  table.fields.find((entry) => !entry.obsolete && (entry.id === fieldName || entry.key === fieldName) && isFileField(entry));

/** Before the files feature plugs in, as a server starts, a record's file waits: the person tries again shortly. */
export const filesUnavailable = () =>
  new GateError(503, "Files can't be added right now: Mercbot is still starting. Try again in a minute.", { code: "apps_files_unavailable" });

/**
 * A record's files and pictures in the home's Database files (D-130): the gate stores one when a file or image field is
 * set (attachFile), and removes the file a change replaced or cleared once the change is in. The files themselves are
 * written by the files feature, which plugs in at start (`impl`: write, remove, real, and pdf and text where the office
 * apps are); without it, nothing is stored.
 * @param {object} dependencies
 * @param {() => { write: Function, remove: Function, real: Function, pdf?: Function, text?: Function } | null} dependencies.impl
 * @param {(ctx: object) => string} dependencies.homeOf
 * @param {Function} dependencies.tableFor the gate's table lookup
 * @param {Function} dependencies.tableAs the guard's table as a ctx may reach it (tableGuard.js), refusing a private one
 * @param {Function} dependencies.get the gate's get, which holds a visitor to their rows and readable fields
 * @param {Function} dependencies.update the gate's update, which sets the field
 * @param {(ctx: object) => { cleared: string[], written: string[] } | null} dependencies.ending what the ctx's
 *   transaction (`ctx.txOptions`) removes as it ends (the gate's filesEnding): a file set in a caller's transaction that is
 *   then undone goes too
 */
export function createRecordFiles({ impl, homeOf, tableFor, tableAs, get, update, ending }) {
  const files = () => {
    const given = impl();
    if (!given) throw filesUnavailable();
    return given;
  };

  /**
   * Writes `upload` ({ source, name, type }, a file the caller may read) as `field`'s file of record `recordId`, and
   * answers the value the gate stores. A picture field takes only a picture, by its bytes.
   */
  async function store(ctx, table, recordId, field, upload) {
    let type = String(upload.type || "");
    if (field.type === "image") {
      type = await pictureKindOf(upload.source);
      if (!type) {
        throw new GateError(400, `${field.label}: must be a picture (PNG, JPEG, GIF or WebP).`, {
          code: "apps_image_not_picture",
          params: { field: field.label }
        });
      }
    }
    const at = { table: table.key, record: String(recordId), field: field.key };
    const written = await files().write(homeOf(ctx), at, upload.source, upload.name);
    return { ...written, type, [STORED_FILE]: true };
  }

  /** Files no record holds any more (replaced, cleared, or left by a change that failed): each removed, never refused. */
  async function removeAll(ctx, paths) {
    const wanted = paths.filter(Boolean);
    if (!wanted.length) return;
    // Before the files feature plugs in (a server starting), they stay: a change already in never fails for them.
    const given = impl();
    if (!given) {
      const one = wanted.length === 1;
      return console.warn(`${one ? "1 record file stays" : `${wanted.length} record files stay`} in Database files, which wasn't ready to remove ${one ? "it" : "them"} yet.`);
    }
    for (const path of wanted) {
      await given.remove(homeOf(ctx), path).catch((error) => console.warn(`Removing a record's old file failed; it stays in Database files: ${error?.message}`));
    }
  }

  /**
   * A record's file or picture (`upload`: { source, name, type }, a file the caller may read), written to Database files
   * and set in one change; a change that fails leaves no file. A member's or a bot's, and only on real records: a
   * draft's practice data takes no files. A visitor's only with `made` (D-140): the caller vouches the record is the one
   * their submission just made, and the field must be one their access lets them write when adding. A copy's public
   * forms are that caller, and may hold a submission to a few files of a set size.
   */
  async function attach(ctx, tableIdOrKey, id, fieldName, upload, { made = false } = {}) {
    if (!made) refuse(ctx);
    if (ctx.practice) throw new GateError(409, "Files are added to real records, not to a draft's practice data.", { code: "apps_files_not_in_practice" });
    const { table } = await tableFor(tableIdOrKey, ctx.options, { forWrite: true });
    const field = fileFieldOf(table, fieldName);
    if (!field) {
      throw new GateError(400, `${table.label} has no file or picture field "${fieldName}".`, {
        code: "apps_record_field_unknown",
        params: { table: table.label, field: String(fieldName) }
      });
    }
    let writer = ctx;
    const access = fence(ctx, table, "create");
    if (access) {
      if (!access.write.has(field.id)) {
        throw new GateError(403, `Visitors can't add ${field.label} to ${table.label}.`, { code: "apps_public_forbidden", params: { table: table.label } });
      }
      // The record is theirs, just made: its file is set past the fence (a visitor doesn't change records), still as them.
      writer = { ...ctx, vouched: true };
    }
    // Whether they may change the table is asked before the file is written to Database files, as update asks it again.
    await tableAs(writer, table.id, { forWrite: true });
    const stored = await store(writer, table, id, field, upload);
    try {
      // A field holding several (D-334) takes it onto the files it holds, read under the record's lock as the change goes in.
      const record = await update(writer, table.id, id, { [field.id]: isMultiple(field) ? addedOnto(stored) : stored });
      ending(writer)?.written.push(stored.path);
      return record;
    } catch (error) {
      await removeAll(ctx, [stored.path]);
      throw error;
    }
  }

  /**
   * A record's document (D-140): `html`, a whole web page, made into a PDF by the files feature's office apps and set as
   * a file field's file (`name`, ending .pdf), as attach sets any file. Refused (503) where the office apps aren't.
   */
  async function document(ctx, tableIdOrKey, id, fieldName, html, name) {
    const make = files().pdf;
    if (!make) throw new GateError(503, "Documents can't be made on this server.", { code: "apps_documents_unavailable" });
    const scratch = await mkdtemp(path.join(os.tmpdir(), "mercbot-record-document-"));
    try {
      const source = path.join(scratch, "document.pdf");
      try {
        await make(homeOf(ctx), html, source);
      } catch (error) {
        // The office apps' refusal in its words (they aren't installed); anything else, a program's output or a path on
        // this server, stays in the log, and the caller hears the fixed sentence (hostRefusal.js).
        if (!isWorded(error)) console.warn("A record's document couldn't be made:", error);
        throw new GateError(503, (isWorded(error) && error.message) || "That document couldn't be made.", { code: "apps_documents_unavailable" });
      }
      return await attach(ctx, tableIdOrKey, id, fieldName, { source, name, type: "application/pdf" });
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }

  /**
   * A record's file or picture to serve, by its record, never by a path: read through the gate, so a visitor gets one
   * only from a record and field the public app lets them read (D-66). A field holding several (D-334) serves its first.
   * Answers { real, path, name, type, size }.
   */
  async function fileOf(ctx, tableIdOrKey, id, fieldName) {
    const { table } = await tableFor(tableIdOrKey, ctx.options);
    const field = fileFieldOf(table, fieldName);
    const value = field ? (valuesIn(field, (await get(ctx, table.id, id))[field.id])[0] ?? null) : null;
    if (!value?.path) throw new GateError(404, "That file isn't there.", { code: "apps_record_file_missing" });
    return { real: await files().real(homeOf(ctx), value.path), path: value.path, name: value.name, type: value.type, size: value.size };
  }

  /**
   * A record's file read as text (D-143), for a script to work from (a book to summarise): read through the gate as
   * fileOf is, so only a file the caller may see. Plain text (txt, md, csv) is read as it is; a document, spreadsheet,
   * presentation or PDF by the files feature's office apps (`text`); any other kind, or one where the office apps
   * aren't, is refused with why. Answers { name, text, more }: at most `max` characters, `more` when there were others.
   */
  async function textOf(ctx, tableIdOrKey, id, fieldName, { max }) {
    const file = await fileOf(ctx, tableIdOrKey, id, fieldName);
    let text;
    if (PLAIN_TEXT.test(file.name) || /^text\//u.test(String(file.type || ""))) {
      const handle = await open(file.real, "r");
      try {
        const bytes = Buffer.alloc(Math.min(Number(file.size) || 0, max * 4));
        const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
        text = bytes.subarray(0, bytesRead).toString("utf8");
      } finally {
        await handle.close();
      }
    } else {
      const read = files().text;
      const answer = read ? await read(homeOf(ctx), file.path) : null;
      if (typeof answer !== "string") {
        throw new GateError(415, `${file.name} can't be read as text here: give it as a text, Word or PDF file.`, {
          code: "apps_file_not_text",
          params: { name: file.name }
        });
      }
      text = answer;
    }
    return { name: file.name, text: text.slice(0, max), more: text.length > max };
  }

  return Object.freeze({
    removeAll,
    attach,
    document,
    fileOf,
    textOf
  });
}
