// A tool's input that a turn builds from what's switched on (a grouped tool's actions still on, a command's reach), made
// once per form it takes: every turn with the same switches offers the same schema object, which the agent converts to
// the model's form once (@jskit-ai/agent's toolSchema keeps its conversion per schema object). A static input is made
// once at its module's top instead. The forms are few (subsets of a tool's handful of actions), and none holds anything
// a home or a person owns: the same on every server.
// readable-check: allow no-process-state - per-process: a cache of tools' input forms built from code
const made = new Map();

// The fields an input is made from (accountTools' account, statusLine and personAsked, made once at its top), told
// apart by identity: an input made from other ones (a test's) is another form.
const fieldIds = new WeakMap();
let fieldsSeen = 0;
const idOf = (field) => {
  if (field === null || (typeof field !== "object" && typeof field !== "function")) return String(field);
  if (!fieldIds.has(field)) fieldIds.set(field, `#${(fieldsSeen += 1)}`);
  return fieldIds.get(field);
};

/**
 * The input `make` builds, made the first time `key` is asked for with these `fields` and the same object every time
 * after.
 * @template T
 * @param {string} key the tool's id and everything else its input depends on, e.g. `mail_labels:list,create`
 * @param {unknown[]} fields the shared fields `make` builds it from
 * @param {() => T} make
 * @returns {T}
 */
export function inputOnce(key, fields, make) {
  const form = `${key}|${fields.map(idOf).join(",")}`;
  if (!made.has(form)) made.set(form, make());
  return made.get(form);
}
