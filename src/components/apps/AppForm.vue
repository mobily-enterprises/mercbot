<script setup>
import { computed, inject, nextTick, onBeforeUnmount, provide, reactive, ref, watch } from "vue";
import { calculate, celSchema, centsOf, freeFormEntries, freeFormTable, idOfValue, isFileField, isFormHeading, isFreeForm, isLookup, isMultiple, isRollup, isSequence, isWorkedOut, limitProblem, moneyPrefix, readsForm, typedTimeProblem, valuesIn } from "@local/apps/shared";
import AppNode from "./AppNode.vue";
import { formulaRecord, refersToRemovedField, showValue } from "./appRuntime.js";
import { APP_DIALOG_KEY, APP_FORM_KEY, APP_SCREEN_KEY, NO_APP_DIALOG } from "./screenKeys.js";
import { EMAIL, SHARED_TYPES, TEXT_INPUT, inputOf, linkItemsOf, personChoices, refreshedDraft, storedOf } from "./fieldValues.js";
import SelectField from "@jskit-ai/http-web/client/components/SelectField";
import RecordFileField from "./RecordFileField.vue";
import AppColourField from "./AppColourField.vue";
import AppRating from "./AppRating.vue";
import { appsApi, errorText } from "./appsApi.js";
import { formOnScreen } from "./appSnapshot.js";
import { mainButtonIndex } from "./appDialogs.js";
import { APP_FORM_KEYS } from "@/components/mercbot/signOutForgets.js";

// A form (D-35). Inputs come from the field types; the app only lists field names. Money is typed
// in units and stored in cents; a link is picked from its table's records, searched on the server as the person types,
// only those the app's people (or a public app's visitors) may read. A calculated field
// (D-78) is shown worked out from what is typed, never typed in. The server checks everything again
// and only writes the fields this form shows. A file or picture (D-130) goes onto the record as soon as it's chosen, on a
// form showing a record of the live app; a form adding a record leaves it out until the record exists.
const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true },
  scope: { type: Object, default: () => ({}) }
});

/** @type {import("../../types.js").ScreenRuntime} */
const runtime = inject(APP_SCREEN_KEY);
// An edit form shows one record of a query; a create form (`table`) starts empty and adds one; a form of its own fields
// (D-334, freeForms.js) starts empty too, hands what is typed to its buttons' steps and adds nothing.
const free = computed(() => isFreeForm(props.node));
const creating = computed(() => Boolean(props.node.table) || free.value);
const queryName = computed(() => (creating.value ? null : runtime.referenced(props.node.record)));
const table = computed(() => {
  if (free.value) return freeFormTable(props.node);
  return creating.value ? runtime.tableNamed(props.node.table) : runtime.queryTable(queryName.value);
});
const record = computed(() => (creating.value ? null : runtime.data[queryName.value]));
const loading = computed(() => !creating.value && runtime.loading.has(queryName.value));
// Why an edit form has no record: its read failed or its table is private (the runtime's `attention`), else it isn't
// there. A read that failed offers Try again, which reads it again.
const missing = computed(() => {
  const why = runtime.attention?.[queryName.value];
  if (why === "private") return { text: "This record isn't available to you: its table is private.", retry: false };
  if (why === "failed") return { text: "This record couldn't load.", retry: true };
  return { text: "This record doesn't exist.", retry: false };
});
const draft = reactive({});
// The file field being uploaded or taken away (`field`, its `file`, how much has gone and how to stop it), and the one
// that didn't go up (`failed`, why, and its file for Try again). `steps`: the button a new record's file waits on, which
// says so, and which Try again presses again.
const attaching = reactive({ field: "", file: null, failed: "", problem: "", percent: null, stop: null, steps: "" });

// What the form draws, in order: its fields, and a long form's section headings among them ({ heading }), which are no field.
const layout = computed(() => (free.value ? freeFormEntries(props.node) : props.node.fields || [])
  .map((entry) => (typeof entry === "string" ? { field: entry } : entry))
  .filter((entry) => isFormHeading(entry) || !refersToRemovedField(entry.field))
  // A form may name a field its own way ({ field, label }), as an app does a shared table's general field.
  .map((entry) => {
    if (isFormHeading(entry)) return entry;
    const def = table.value?.fields.find((field) => field.key === entry.field);
    return { ...entry, def: def && entry.label ? { ...def, label: entry.label } : def };
  })
  .filter((entry) => isFormHeading(entry) || (entry.def && !(isFileField(entry.def) && !(creating.value ? runtime.filesOnNew : runtime.attachesFiles)))));
const entries = computed(() => layout.value.filter((entry) => !isFormHeading(entry)));
// A create form's chosen files and pictures, by field: they go onto the record once its button has made it.
const pending = reactive({});

// A link field's picker: the record it links to now (each, for a field holding several, D-334), and the records it can
// be set to, read through the screen's runtime (a page of 100, or those whose title has what was typed), so a visitor
// sees only what they may read. A read that failed says so under the field (`failed`) until the next one answers.
const links = reactive({ now: {}, choices: {}, loading: {}, failed: {} });
const nowItems = (key) => {
  const held = [].concat(links.now[key] ?? []);
  if (!Array.isArray(draft[key])) return held;
  // A field holding several: the records picked since too, so a search keeps each chip's title.
  const picked = new Set(draft[key].map(String));
  const kept = [...held, ...(links.choices[key] || [])].filter((item) => picked.has(item.value));
  return kept.filter((item, index) => kept.findIndex((other) => other.value === item.value) === index);
};
const linkProblem = (key) => (links.failed[key] ? "The records to pick from couldn't load. Type to search again." : "");
const searching = {};
// Each field's searches in order: only the last one's answer shows, whichever answers last.
const asked = {};
async function findLinks(key, text = "") {
  // The chosen record's own title, which the field shows whenever it isn't focused (Vuetify's search follows the
  // selection then): no search, or its answer would leave the picker only the records named like it.
  if (text && text === linkItems(key).find((item) => item.value === String(draft[key]))?.title) return;
  clearTimeout(searching[key]);
  searching[key] = setTimeout(async () => {
    const turn = (asked[key] = (asked[key] || 0) + 1);
    links.loading[key] = true;
    try {
      const items = await runtime.linkChoices(props.path, key, text);
      if (turn !== asked[key]) return;
      links.choices[key] = [...nowItems(key).filter((now) => !items.some((item) => item.value === now.value)), ...items];
      links.failed[key] = false;
    } catch {
      if (turn === asked[key]) {
        links.choices[key] = nowItems(key);
        links.failed[key] = true;
      }
    } finally {
      if (turn === asked[key]) links.loading[key] = false;
    }
  }, text ? 300 : 0);
}
const linkItems = (key) => links.choices[key] || nowItems(key);

// Values as typed: money in units, links as the linked record's id (a list of them, for a field holding several).
// `typedValue` only works it out (for comparing, as `changed` does); `toInput` is for a value going into the draft, and
// notes a link's records for its picker.
const typedValue = (field, value) => {
  if (SHARED_TYPES.has(field.type)) return inputOf(field, value);
  if (field.type === "link" && isMultiple(field)) return valuesIn(field, value).map(idOfValue);
  if (value === null || value === undefined) return field.type === "yesno" ? false : "";
  if (field.type === "money") return String(Number(value) / 100);
  if (field.type === "link") return String(value.id);
  return value;
};
const toInput = (field, value) => {
  if (field.type === "link" && value !== null && value !== undefined) {
    links.now[field.key] = isMultiple(field) ? linkItemsOf(field, value) : linkItemsOf(field, value)[0];
  }
  return typedValue(field, value);
};
const toStored = (field, value) => {
  if (SHARED_TYPES.has(field.type)) return storedOf(field, value);
  if (field.type === "money") return value === "" || value === null ? null : centsOf(value) ?? Math.round(Number(value) * 100);
  if (field.type === "number") return value === "" || value === null ? null : Number(value);
  if (field.type === "link" && isMultiple(field)) return storedOf(field, value);
  if (field.type === "link") return value === "" || value === null || value === undefined ? null : String(value);
  return value === "" ? null : value;
};

const typedIn = (entry) => !isFileField(entry.def) && !isWorkedOut(entry.def);
// What a worked-out field's hint says it is: a roll-up, a sequence or a lookup (D-334), or a calculated field.
const workedHint = (def) => {
  if (isRollup(def)) return "Adds up the records linked to this one";
  if (isSequence(def)) return "Numbered as the record is added";
  return isLookup(def) ? "From the linked record" : "Calculated";
};

// A create form's remembered fields ({ field, remember: true }): each starts at the value the last record was added with,
// kept on this device for the app's table, so a channel picked once stays picked across reloads. A link with nothing
// remembered starts at the only record it can link to, when there's one (D-241): a home's one to-do list. Signing out
// forgets them (D-284).
const rememberedKey = (entry) => `${APP_FORM_KEYS}${runtime.slug}.${table.value?.key}.${entry.field}`;
// A link holding several (D-334) isn't remembered: its records' titles aren't kept with it.
const remembers = (entry) => entry.remember === true && typedIn(entry) && !(entry.def.type === "link" && isMultiple(entry.def));
const remembering = () => (creating.value && typeof window !== "undefined" ? entries.value.filter(remembers) : []);
/** A remembered link with nothing remembered: the only record it can link to, once its choices answer, unless typed. */
async function onlyChoice(entry) {
  const items = await runtime.linkChoices(props.path, entry.field, "").catch(() => []);
  if (items.length !== 1 || ![null, undefined, ""].includes(draft[entry.field])) return;
  links.now[entry.field] = items[0];
  links.choices[entry.field] = items;
  draft[entry.field] = items[0].value;
}
function recall() {
  for (const entry of remembering()) {
    try {
      const kept = JSON.parse(window.localStorage.getItem(rememberedKey(entry)) || "null");
      if (!kept || kept.value === undefined) {
        if (entry.def.type === "link" && runtime.linkChoices) onlyChoice(entry);
        continue;
      }
      if (entry.def.type === "link") links.now[entry.field] = { value: String(kept.value), title: String(kept.title ?? `#${kept.value}`) };
      draft[entry.field] = entry.def.type === "link" ? String(kept.value) : kept.value;
    } catch {
      // A value this device can't read is no value.
    }
  }
}
function keep() {
  for (const entry of remembering()) {
    const value = draft[entry.field];
    if (value === "" || value === null || value === undefined) continue;
    const title = entry.def.type === "link" ? linkItems(entry.field).find((item) => item.value === value)?.title : undefined;
    try {
      window.localStorage.setItem(rememberedKey(entry), JSON.stringify({ value, ...(title ? { title } : {}) }));
    } catch {
      // A device that keeps nothing starts the next one empty.
    }
  }
}

// A create form's presets (D-231): what its buttons give every record added here, by field ("=today()", "Dinner"). A
// field the form shows starts at its preset, so the person sees the value the record will have and can change it, and
// the server keeps what they typed there. A link's preset (a record's page, "=params.id") isn't shown in its picker,
// which has no title for it: left empty, the server gives it.
const presets = computed(() => {
  if (!props.node.table) return {}; // an edit form, or a form of its own fields, adds no record to preset
  const steps = (list) => (list || []).flatMap((step) => (step?.if ? [...steps(step.if.then), ...steps(step.if.else)] : [step]));
  const adding = (props.node.buttons || []).flatMap((button) => steps(button?.do))
    .filter((step) => step?.create?.table === props.node.table && step.create.values === "=form.values");
  return Object.assign({}, ...adding.map((step) => step.create.preset || {}));
});
function preset() {
  for (const entry of entries.value) {
    if (!typedIn(entry) || entry.def.type === "link" || !Object.hasOwn(presets.value, entry.field)) continue;
    const value = runtime.evaluate(presets.value[entry.field]);
    if (value !== undefined && value !== null) draft[entry.field] = toInput(entry.def, value);
  }
}

// A create form's fields start at their defaults (D-334): a value, or a formula of today(), now() and me worked out as the
// screen's own are, so the person sees what the record will get and can change it. A presets' value goes over it; a link
// has none, and a formula the screen can't work out (me on a public screen) is left to the server.
function defaults() {
  if (!creating.value) return;
  for (const entry of entries.value) {
    const fallback = entry.def?.options?.default;
    if (!typedIn(entry) || entry.def.type === "link" || fallback === undefined || fallback === null) continue;
    const value = runtime.evaluate(fallback);
    if (value !== undefined && value !== null) draft[entry.field] = toInput(entry.def, value);
  }
}

// A new record's empty fields aren't wrong yet: their problems show once the person has typed there.
const touched = reactive(new Set());
function reset(next = record.value) {
  touched.clear();
  for (const key of Object.keys(pending)) delete pending[key];
  for (const key of Object.keys(draft)) delete draft[key];
  for (const field of table.value?.fields || []) draft[field.key] = toInput(field, next?.[field.key]);
  defaults();
  preset();
  recall();
}
// Read again while open (a live screen, D-144): what the person typed stays, the rest shows the record as it is now.
watch(record, (next, previous) => {
  const fields = table.value?.fields || [];
  const fresh = refreshedDraft(fields, draft, touched, previous, next, toInput);
  if (!fresh.touched.size) return reset(next);
  Object.assign(draft, fresh.draft);
  touched.clear();
  fresh.touched.forEach((key) => touched.add(key));
}, { immediate: true });

// Material 3's text field (D-170 amended): its helper text under it, shown until a problem takes its place, and its
// suffix (the unit) after the value; the label only names the field. A hinted field keeps 8px under its hint.
// A money field shows the home's currency sign before the amount typed ("€"); none while the home has no currency.
const helper = (entry) => ({
  ...(entry.hint ? { hint: String(entry.hint), persistentHint: true, class: "app-form__hinted" } : {}),
  ...(entry.suffix ? { suffix: String(entry.suffix) } : {}),
  ...(entry.def?.type === "money" && moneyPrefix() ? { prefix: moneyPrefix() } : {})
});

/** How much of the file going up has gone, in percent, which its field shows. */
const uploading = (percent) => {
  attaching.percent = percent;
};

/** `file` going up as field `field`'s, with Cancel; answers why it didn't ("" once it's on). */
async function sending(field, file, send) {
  const stop = new AbortController();
  Object.assign(attaching, { field, file, failed: "", problem: "", percent: null, stop });
  try {
    await send(stop.signal);
    attaching.file = null;
    return "";
  } catch (error) {
    const why = error?.cancelled ? "Cancelled." : errorText(error, "That file didn't upload.");
    Object.assign(attaching, { failed: field, problem: why });
    return why;
  } finally {
    Object.assign(attaching, { field: "", stop: null });
  }
}

/**
 * A chosen file onto the record at once, or (`file` null) the record's taken away, or for a field holding several (D-334)
 * the files it keeps (`kept`) once one is taken off; the screen's lists read it again.
 */
async function attach(entry, file, kept = null) {
  // One at a time: the file fields take nothing while one goes up.
  if (attaching.field) return;
  // By the field's name: an app's tables come without field ids.
  const why = file
    ? await sending(entry.field, file, (signal) => appsApi.attachFile(table.value.key, record.value.id, entry.field, file, uploading, signal))
    : await sending(entry.field, null, () => appsApi.updateRecord(table.value.key, record.value.id, { [entry.field]: kept }));
  if (!why) await runtime.reloadChanged([table.value.id]);
}
/** Files chosen for a field holding several (D-334), each onto the record in turn: one that doesn't go up stops the rest. */
async function attachEach(entry, files) {
  for (const file of files.filter((each) => each !== attaching.file)) {
    await attach(entry, file);
    if (attaching.failed) return;
  }
}
/** What a file field's card shows as chosen: the file going up or that didn't, as a list for a field holding several. */
function chosenOf(entry) {
  const file = attaching.field === entry.field || attaching.failed === entry.field ? attaching.file : null;
  return isMultiple(entry.def) ? (file ? [file] : []) : file;
}

/** A file that didn't go up, sent again: the record's at once, or a new record's by pressing its button again. */
function retry(entry) {
  if (creating.value) return attaching.steps && submit(attaching.steps);
  return attach(entry, attaching.file);
}
/** A chosen file put aside: the field is as it was. */
function putAside(entry) {
  if (creating.value) delete pending[entry.field];
  Object.assign(attaching, { failed: "", problem: "", file: null });
}
const storedValues = () => Object.fromEntries(entries.value.filter(typedIn).map((entry) => [entry.field, toStored(entry.def, draft[entry.field])]));

/** The record as the form holds it now, as formulas see it, its calculated fields worked out from what is typed. */
function formRecord(asFormulas) {
  const current = { ...formulaRecord(table.value, record.value) };
  for (const entry of entries.value) if (typedIn(entry)) current[entry.field] = formulaRecord(table.value, { [entry.field]: toStored(entry.def, draft[entry.field]) })[entry.field];
  // A file chosen for a new record goes on once the record is made; its formulas see it now, by its name, so a button can
  // wait for one (`form.picture == ""` until a picture is chosen).
  // Several chosen (D-334) are their names' list.
  for (const entry of creating.value ? entries.value : []) {
    if (!isFileField(entry.def) || !pending[entry.field]) continue;
    current[entry.field] = isMultiple(entry.def) ? pending[entry.field].map((file) => String(file.name || "")) : String(pending[entry.field].name || "");
  }
  return table.value ? calculate(table.value, current, { asFormulas }) : current;
}
const worked = computed(() => formRecord(false));

// In a dialog opened with its row (D-334), the form's formulas read that row too, as the server's do.
function formScope(valid = true, changed = false) {
  return {
    variables: { ...props.scope.variables, form: { ...celSchema(table.value), valid: "bool", changed: "bool", values: "map" } },
    values: { ...props.scope.values, form: { ...formRecord(true), valid, changed, values: storedValues() } }
  };
}

// The record as the form holds it for a field's own rules (`showIf`, `required`), worked out once each time the form
// changes, and only for a field that has one: never again for each field asked.
const fieldScope = computed(() => formScope());
const shown = (entry) => entry.showIf === undefined || runtime.evaluate(entry.showIf, fieldScope.value) === true;
/** Whether the heading at `index` of the layout has a field shown under it, before the next heading: else it isn't drawn. */
const headsAField = (index) => {
  const after = layout.value.slice(index + 1);
  const next = after.findIndex(isFormHeading);
  return (next === -1 ? after : after.slice(0, next)).some(shown);
};
// A yes/no is never missing, as the server holds it (unticked is no), so it shows no mark and makes no "* indicates
// required".
const required = (entry) => entry.def.type !== "yesno" && Boolean(entry.def.options?.required || (entry.required !== undefined && runtime.evaluate(entry.required, fieldScope.value) === true));
const labelOf = (entry) => entry.def.label + (required(entry) ? " *" : "");
// A choice that must be made among two to four is Material 3's radio group, every choice in sight; one that may be left
// empty keeps the select, which can be cleared (a radio can't be unset), as does one with more choices than a glance
// takes, and one a formula requires, which would turn from one into the other as the person types.
const asRadios = (entry) => {
  const count = entry.def.type === "choice" ? (entry.def.options?.choices || []).length : 0;
  return count >= 2 && count <= 4 && (entry.def.options?.required === true || entry.required === true);
};
const problem = (entry) => {
  if (isWorkedOut(entry.def)) return "";
  const value = draft[entry.field];
  const blank = value === "" || value === null || value === undefined || (Array.isArray(value) && !value.length);
  if (required(entry) && blank) return `${entry.def.label} is required`;
  if (entry.def.type === "email" && value && !EMAIL.test(value)) return "Enter a valid email";
  if (["number", "money"].includes(entry.def.type) && value !== "" && value !== null && !Number.isFinite(Number(value))) return "Enter a number";
  if (typedTimeProblem(entry.def, value)) return typedTimeProblem(entry.def, value);
  // The field's own min, max and pattern (D-140), as the server checks them.
  const limit = limitProblem(entry.def, toStored(entry.def, value));
  return limit ? `${entry.def.label} ${limit}` : "";
};
const valid = computed(() => entries.value.filter(shown).every((entry) => !problem(entry)));
// A form with a field that must be filled in says what its mark means first (Material 3's text fields).
const marksRequired = computed(() => !props.node.readOnly && entries.value.some((entry) => shown(entry) && typedIn(entry) && required(entry)));
const shownProblem = (entry) => (creating.value && !touched.has(entry.field) ? "" : problem(entry));
const changed = computed(() => entries.value.some((entry) => String(draft[entry.field] ?? "") !== String(typedValue(entry.def, record.value?.[entry.field]) ?? "")));
const buttonScope = computed(() => formScope(valid.value, changed.value));
// The fields still wrong, by label, and whether a button the app's Builder disabled while the form is wrong (its rule
// reads form.valid) is disabled now: the form then says what to fill in under its buttons, so it never just waits.
const wrongFields = computed(() => entries.value.filter((entry) => shown(entry) && problem(entry)).map((entry) => entry.def.label));
const waitsForFields = computed(() => !valid.value && (props.node.buttons || []).some((button) =>
  typeof button?.disabled === "string" && button.disabled.includes("form.valid") && runtime.evaluate(button.disabled, buttonScope.value) === true));

// What this form shows now, for the app's chat (D-147): read as the person sends a message (appSnapshot.js).
const onScreen = () => formOnScreen({
  table: table.value,
  record: record.value,
  creating: creating.value,
  free: free.value,
  entries: entries.value.filter(shown),
  draft,
  toInput: typedValue
});
const forms = runtime.forms;
forms?.set(props.path, onScreen);
onBeforeUnmount(() => forms?.delete(props.path));

// After a create form's button succeeds, it's empty again for the next one. The record is made first and its files put
// on after (the person's choice, 28 Nov): meanwhile the form keeps what was typed, its fields and buttons wait, and the
// button pressed says it waits for the file, so pressing again can't add another record. A file that fails or is
// cancelled takes the record away again: nothing is saved half-done, and the form keeps its values and the file, with
// Try again.
const fileGoingUp = computed(() => Boolean(attaching.field));
const card = ref(null);
/** The button whose steps are `steps` (`<path>/buttons/<n>/do`), or null. */
const buttonOf = (steps) => (props.node.buttons || [])[Number(/\/buttons\/(\d+)\/do$/u.exec(String(steps))?.[1] ?? -1)] ?? null;
/** Whether a button's steps send what the form holds (`form.values`, a field of `form`): those wait for a right form. */
const sendsForm = (steps) => readsForm(buttonOf(steps)?.do);
/** A form pressed while wrong: every field's problem shows, and the first wrong field takes the focus. */
async function showProblems() {
  for (const entry of entries.value) if (shown(entry)) touched.add(entry.field);
  await nextTick();
  // The card is in the page once the form shows its fields; the server's render has none to focus.
  const element = card.value?.$el;
  const first = element ? element.querySelector(".v-input--error input, .v-input--error textarea") : null;
  if (first) first.focus();
}
async function submit(steps) {
  if (fileGoingUp.value) return;
  // A button sending a wrong form runs nothing, and says what's wrong where it is.
  if (!valid.value && sendsForm(steps)) return showProblems();
  Object.assign(attaching, { failed: "", problem: "", steps });
  // Pressed with the id of the row its dialog was opened with (D-334), if any, as a row's own buttons are.
  const row = props.scope.record && props.scope.table ? (props.scope.record.id ?? null) : null;
  const result = await runtime.run(steps, { formValues: storedValues(), row });
  // A form of its own fields keeps what was typed: a report's period stays for the next one.
  if (!result || !creating.value || free.value) return;
  // The record this form's button made, and the files chosen for it, each put on once it exists.
  const made = (result.created || []).find((entry) => entry.table === table.value?.key && entry.files);
  // Each of a field holding several (D-334) in turn.
  const chosen = Object.entries(pending).filter(([field]) => made?.files.includes(field)).flatMap(([field, files]) => [].concat(files ?? []).map((file) => [field, file]));
  for (const [field, file] of chosen) {
    const why = await sending(field, file, (signal) => runtime.attachNew(made, field, file, uploading, signal));
    if (why) {
      await appsApi.obsoleteRecord(made.table, made.id).catch(() => {
        attaching.problem = `${why} The record was saved without it: add the file from the record.`;
      });
      await runtime.reloadChanged([table.value.id]);
      return;
    }
  }
  attaching.steps = "";
  keep();
  reset(null);
  if (chosen.length) await runtime.reloadChanged([table.value.id]);
}
/**
 * In a dialog (D-167, D-170), the form's main button (its primary one, else its first) is the dialog's own action: in the
 * top bar of one filling a phone's screen, at the foot of any other after its Cancel. It leaves the form's own row; one
 * that asks first stays in the row, where it asks.
 * @type {import("../../types.js").AppDialog}
 */
const dialog = inject(APP_DIALOG_KEY, NO_APP_DIALOG);
const mainIndex = computed(() => mainButtonIndex(props.node));
const inBar = computed(() => (dialog.takesMain ?? dialog.fullscreen).value && mainIndex.value >= 0);
// In a dialog, full screen or not, the fields sit straight on the dialog's surface (Material 3): the form has no card of
// its own there, tinted and inset inside the dialog's.
const inDialog = dialog !== NO_APP_DIALOG;
// Only what this form offered is taken back: a second form in the dialog with no main action of its own (a picture
// beside the title, saved as it changes) leaves the first one's at the dialog's foot.
let offering = false;
const takeBack = () => {
  if (offering) dialog.offer(null);
  offering = false;
};
watch(inBar, (offered) => {
  if (!offered) return takeBack();
  offering = true;
  const button = props.node.buttons[mainIndex.value];
  const steps = `${props.path}/buttons/${mainIndex.value}/do`;
  dialog.offer(reactive({
    label: computed(() => (attaching.steps === steps && fileGoingUp.value ? "Waiting for the file…" : String(runtime.evaluate(button.label, buttonScope.value) ?? ""))),
    // Its own rule disables it; while steps run or a file goes up it is pending (v-pending), never disabled.
    disabled: computed(() => runtime.evaluate(button.disabled, buttonScope.value) === true),
    pending: computed(() => runtime.busy.value || fileGoingUp.value),
    press: () => submit(steps)
  }));
}, { immediate: true });
onBeforeUnmount(takeBack);
provide(APP_FORM_KEY, {
  busy: fileGoingUp,
  // The button whose new record waits for its file, which says so.
  waitingFor: computed(() => (fileGoingUp.value && creating.value ? attaching.steps : "")),
  submit
});
</script>

<template>
  <!-- In a dialog the form is the dialog's own content: no card of its own, the text the surface's, and room above for a
       field's floating label (a card clips what pokes out of it). -->
  <v-card
    ref="card"
    flat
    :variant="inDialog ? 'text' : undefined"
    :color="inDialog ? 'on-surface' : undefined"
    class="app-form"
    :class="inDialog ? 'app-form--in-dialog' : 'pa-4'"
  >
    <template v-if="loading">
      <v-skeleton-loader v-for="index in entries.length || 3" :key="index" type="text" class="mb-4" />
    </template>
    <div v-else-if="!creating && !record" class="d-flex align-center flex-wrap ga-2 text-on-surface-variant" role="status" data-testid="app-form-missing">
      {{ missing.text }}
      <v-btn v-if="missing.retry" variant="text" size="small" @click="runtime.load(queryName)">Try again</v-btn>
    </div>
    <template v-else>
      <!-- While a new record's file goes up, what was typed waits with it: Cancel on its card stays enabled. A record of
           a table the person may only read shows its values, which they can't change (appReadOnly.js). -->
      <p v-if="marksRequired" class="app-form__required">* indicates required</p>
      <v-defaults-provider :defaults="fileGoingUp && creating ? { global: { disabled: true } } : node.readOnly ? { global: { readonly: true } } : {}">
        <template v-for="(entry, index) in layout" :key="entry.field ?? `heading-${index}`">
          <!-- A long form's section heading (Material 3's title-small subheader) over the fields after it, when one shows. -->
          <template v-if="isFormHeading(entry)">
            <h3 v-if="headsAField(index)" class="app-form__heading">{{ entry.heading }}</h3>
          </template>
          <template v-else-if="shown(entry)">
            <v-text-field
              v-if="isWorkedOut(entry.def)"
              :model-value="showValue(entry.def, worked[entry.field])"
              :label="entry.def.label"
              :hint="workedHint(entry.def)"
              persistent-hint
              readonly
              variant="outlined"
              density="comfortable"
              class="mb-2"
              data-testid="app-form-calculated"
            />
            <!-- readable-check: allow selection-field - data: the home's people come with the app, read once when it opens -->
            <v-select
              v-else-if="entry.def.type === 'person'"
              v-bind="helper(entry)"
              v-model="draft[entry.field]"
              :items="personChoices(runtime.people || [], record?.[entry.field])"
              item-title="name"
              item-value="id"
              :label="labelOf(entry)"
              :error-messages="shownProblem(entry)"
              :multiple="isMultiple(entry.def)"
              :chips="isMultiple(entry.def)"
              :closable-chips="isMultiple(entry.def)"
              @update:model-value="touched.add(entry.field)"
              variant="outlined"
              density="comfortable"
              clearable
            />
            <!-- readable-check: allow selection-field - data: a tags field's allowed tags are part of its table's definition, read with the form -->
            <v-combobox
              v-else-if="entry.def.type === 'tags'"
              v-bind="helper(entry)"
              v-model="draft[entry.field]"
              :items="entry.def.options?.choices || []"
              :label="labelOf(entry)"
              :error-messages="shownProblem(entry)"
              @update:model-value="touched.add(entry.field)"
              multiple
              chips
              closable-chips
              variant="outlined"
              density="comfortable"
            />
            <v-textarea
              v-else-if="entry.def.type === 'longtext' || entry.def.type === 'address'"
              v-bind="helper(entry)"
              v-model="draft[entry.field]"
              :label="labelOf(entry)"
              :error-messages="shownProblem(entry)"
              :autocomplete="entry.def.type === 'address' ? 'street-address' : undefined"
              @update:model-value="touched.add(entry.field)"
              auto-grow
              :rows="entry.def.type === 'address' ? 2 : 3"
              variant="outlined"
              density="comfortable"
            />
            <!-- A colour field (D-334) is the palette's swatches, one picked. -->
            <AppColourField
              v-else-if="entry.def.type === 'colour'"
              v-model="draft[entry.field]"
              :label="labelOf(entry)"
              :error-messages="shownProblem(entry) || ''"
              :required="Boolean(entry.def.options?.required)"
              :readonly="Boolean(node.readOnly)"
              @update:model-value="touched.add(entry.field)"
            />
            <v-radio-group
              v-else-if="asRadios(entry)"
              v-bind="helper(entry)"
              v-model="draft[entry.field]"
              :label="labelOf(entry)"
              :error-messages="shownProblem(entry)"
              color="primary"
              @update:model-value="touched.add(entry.field)"
            >
              <v-radio v-for="item in entry.def.options.choices" :key="item" :label="item" :value="item" />
            </v-radio-group>
            <!-- readable-check: allow selection-field - data: a choice field's options are part of its table's definition, read with the form -->
            <v-select
              v-else-if="entry.def.type === 'choice'"
              v-bind="helper(entry)"
              v-model="draft[entry.field]"
              :items="entry.def.options?.choices || []"
              :label="labelOf(entry)"
              :error-messages="shownProblem(entry)"
              @update:model-value="touched.add(entry.field)"
              variant="outlined"
              density="comfortable"
              clearable
            />
            <RecordFileField
              v-else-if="isFileField(entry.def) && creating"
              in-app
              :field="entry.def"
              :chosen="pending[entry.field] || null"
              :going-file="attaching.file"
              :problem="attaching.failed === entry.field ? attaching.problem : ''"
              :busy="attaching.field === entry.field"
              :progress="attaching.percent"
              :disabled="Boolean(attaching.field)"
              @update:chosen="(file) => { putAside(entry); if (file && (!Array.isArray(file) || file.length)) pending[entry.field] = file; }"
              @cancel="attaching.stop?.abort()"
              @retry="retry(entry)"
            />
            <RecordFileField
              v-else-if="isFileField(entry.def)"
              in-app
              :field="entry.def"
              :current="record?.[entry.field] || null"
              :chosen="chosenOf(entry)"
              :problem="attaching.failed === entry.field ? attaching.problem : ''"
              :busy="attaching.field === entry.field"
              :progress="attaching.percent"
              :disabled="Boolean(attaching.field)"
              @update:chosen="(file) => (Array.isArray(file) ? (file.length ? attachEach(entry, file) : putAside(entry)) : file ? attach(entry, file) : putAside(entry))"
              @update:current="(value) => (isMultiple(entry.def) ? attach(entry, null, value) : value === null && attach(entry, null))"
              @cancel="attaching.stop?.abort()"
              @retry="retry(entry)"
            />
            <!-- A rating (D-334) is its stars, tapped to rate and tapped again to clear. -->
            <AppRating
              v-else-if="entry.def.type === 'rating'"
              v-model="draft[entry.field]"
              :field="entry.def"
              :label="labelOf(entry)"
              :hint="entry.hint ? String(entry.hint) : ''"
              :error-messages="shownProblem(entry)"
              @update:model-value="touched.add(entry.field)"
            />
            <!-- A yes/no value is Material 3's checkbox, the box then its label: the form saves it later, with its button,
                 where a switch would say it took effect at once. Unticked is an answer, so it never shows the required mark. -->
            <v-checkbox
              v-else-if="entry.def.type === 'yesno'"
              v-model="draft[entry.field]"
              v-bind="helper(entry)"
              :label="labelOf(entry)"
              :error-messages="shownProblem(entry)"
              color="primary"
              :hide-details="!entry.hint && !shownProblem(entry)"
              :class="entry.hint ? '' : 'mb-4'"
              @update:model-value="touched.add(entry.field)"
            />
            <SelectField
              v-else-if="entry.def.type === 'link'"
              v-bind="helper(entry)"
              v-model="draft[entry.field]"
              :items="linkItems(entry.field)"
              :loading="Boolean(links.loading[entry.field])"
              :multiple="isMultiple(entry.def)"
              :chips="isMultiple(entry.def)"
              :closable-chips="isMultiple(entry.def)"
              searchable
              no-filter
              :clearable="!entry.def.options?.required"
              :label="labelOf(entry)"
              :error-messages="shownProblem(entry) || linkProblem(entry.field)"
              variant="outlined"
              density="comfortable"
              class="mb-2"
              @update:model-value="touched.add(entry.field)"
              @focus="!links.choices[entry.field] && findLinks(entry.field)"
              @update:search="(text) => findLinks(entry.field, text)"
            />
            <v-text-field
              v-else
              v-bind="helper(entry)"
              v-model="draft[entry.field]"
              :type="TEXT_INPUT[entry.def.type] || 'text'"
              :step="entry.def.type === 'money' ? '0.01' : undefined"
              :placeholder="entry.def.type === 'duration' ? '1h30' : undefined"
              :label="labelOf(entry)"
              :error-messages="shownProblem(entry)"
              @update:model-value="touched.add(entry.field)"
              variant="outlined"
              density="comfortable"
            />
          </template>
        </template>
      </v-defaults-provider>
      <p v-if="waitsForFields" class="app-form__missing">Fill in: {{ wrongFields.join(", ") }}</p>
      <div v-if="(node.buttons || []).length > (inBar ? 1 : 0)" class="d-flex justify-end ga-2">
        <template v-for="(button, index) in node.buttons" :key="index">
          <AppNode v-if="!(inBar && index === mainIndex)" :node="button" :path="`${path}/buttons/${index}`" :scope="buttonScope" />
        </template>
      </div>
    </template>
  </v-card>
</template>

<style scoped>
.app-form {
  max-width: 640px;
}
/* A field's message line holds its hint or its problem, and the next outlined field's label rides on its top edge: 8px
   between fields keeps the two apart. */
.app-form :deep(.v-input + .v-input) {
  margin-top: 8px;
}
/* A hint fills its message line to the bottom, where the next outlined field's floating label rides: 8px more under it,
   as padding, since a margin would fold into the next field's. */
.app-form :deep(.app-form__hinted) {
  padding-bottom: 8px;
}
/* A hint wraps and is never cut off (Material 3's body-small, 12/16): Vuetify's 12px lines in a box that hides what
   overflows it lost the foot of a second line. */
.app-form :deep(.v-messages__message) {
  line-height: 16px;
}
.app-form :deep(.v-input__details) {
  overflow: visible;
}
/* A checkbox has no outline for its message line to sit inside: its hint starts under its box, on the form's keyline. */
.app-form :deep(.v-checkbox .v-input__details) {
  padding-inline: 0;
}
/* A radio group's label and its hint, likewise, start on the form's keyline with its first radio. */
.app-form :deep(.v-radio-group .v-input__details) {
  padding-inline: 0;
}
/* A section heading: Material 3's title-small subheader, 16px above it (none at the form's top) and 8px under it. */
.app-form__heading {
  margin: 16px 0 8px;
  font-size: 14px;
  line-height: 20px;
  font-weight: 600;
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-form__heading:first-child {
  margin-top: 0;
}
/* "* indicates required": body-small in the muted colour, over the first field. */
.app-form__required {
  margin: 0 0 16px;
  font-size: 12px;
  line-height: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-form__missing {
  margin: 0 0 8px;
  font-size: 12px;
  line-height: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-form--in-dialog {
  overflow: visible;
  padding-top: 8px;
}
</style>
