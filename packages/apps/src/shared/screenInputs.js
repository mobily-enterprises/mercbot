import { isObject } from "./definitions.js";

// A box keeping a screen value (`bind`) of a form field's kind (D-334): a date, a date and time, a yes/no or a choice of
// its own `options`, drawn with the control a form draws that field with (AppStateInput.vue). Each keeps the screen
// value of its kind: a date one "YYYY-MM-DD" text (screenState.js), a date and time one the moment as text, as a datetime
// field stores it ("2026-12-01T18:30:00.000Z"), a yes/no one true or false, a choice one its chosen option's value.

/** Each such box's inputType, and the screen value type (`state.<name>.type`) it keeps. */
export const BOUND_BOXES = Object.freeze({ date: "date", datetime: "string", yesno: "bool", choice: "string" });

const KEPT = {
  date: 'a date box keeps a date screen value: declare state.%s as { "type": "date" }, "YYYY-MM-DD" text.',
  datetime: 'a date and time box keeps a text screen value, the moment chosen: declare state.%s as { "type": "string" }.',
  yesno: 'a yes/no box keeps a yes/no screen value: declare state.%s as { "type": "bool" }.',
  choice: 'a choice box keeps a text screen value, its chosen option\'s value: declare state.%s as { "type": "string" }.'
};
const CHOICES = Object.freeze({ fewest: 2, most: 20 });
const OPTION_LABEL = /^[^=\s].{0,39}$/su;

/**
 * A box's inputType and `options` against what it does (listParts.js checkInput): a date, date and time, yes/no or choice
 * box only keeps a screen value, of its own kind, and only a choice box has options, 2 to 20 of { value, label }, its
 * screen value starting at one of them or at "" for none chosen.
 */
export function checkBoundBox(path, node, { report, screenState }) {
  const kind = BOUND_BOXES[node.inputType];
  if (node.options !== undefined && node.inputType !== "choice") report(`${path}.options`, 'only a choice box has options: give it "inputType": "choice".');
  if (!kind) return;
  if (node.onSave !== undefined || node.onEnter !== undefined) {
    report(`${path}.inputType`, `${node.inputType} is for a box keeping a screen value (bind); a box adding or saving what was typed is text, number or money.`);
    return;
  }
  const [scope, name] = String(node.bind || "").split(".");
  const kept = scope === "state" && Object.hasOwn(screenState || {}, name) ? screenState[name] : null;
  if (kept && (kept.type ?? "string") !== kind) report(`${path}.bind`, KEPT[node.inputType].replace("%s", name));
  if (node.inputType !== "choice") return;
  const options = node.options;
  if (!Array.isArray(options) || options.length < CHOICES.fewest || options.length > CHOICES.most) {
    report(`${path}.options`, `is ${CHOICES.fewest} to ${CHOICES.most} options to choose from, each { "value": "s", "label": "Small" }.`);
    return;
  }
  const seen = new Set();
  options.forEach((option, index) => {
    const at = `${path}.options[${index}]`;
    if (!isObject(option)) return report(at, 'is { "value": "s", "label": "Small" }.');
    for (const key of Object.keys(option).filter((entry) => !["value", "label"].includes(entry))) report(`${at}.${key}`, "an option has only value and label.");
    if (typeof option.value !== "string" || !option.value || option.value.startsWith("=")) {
      report(`${at}.value`, 'is the words the screen value gets when this option is chosen, such as "s".');
    } else if (seen.has(option.value)) {
      report(`${at}.value`, `"${option.value}" is already another option's value: each option sets its own.`);
    }
    seen.add(option.value);
    if (typeof option.label !== "string" || !OPTION_LABEL.test(option.label)) report(`${at}.label`, "is the option's name as the person reads it, plain words of 1 to 40 characters.");
  });
  const start = kept?.default ?? "";
  if (kept && (kept.type ?? "string") === kind && start !== "" && !options.some((option) => option?.value === start)) {
    report(`${path}.bind`, `state.${name} starts at "${start}", which is none of the options' values: start it at one of them, or "" for none chosen.`);
  }
}

/**
 * What a tryout tells of such a box (trial.js outline): its kind and what it holds as the person reads it (a yes/no's
 * "Yes" or "No", a choice's option label), a choice's options too; nothing for any other box.
 */
export function boundBoxShown(node, kept) {
  if (!BOUND_BOXES[node.inputType] || !node.bind) return {};
  if (node.inputType === "yesno") return { kind: "yesno", holds: kept === true ? "Yes" : "No" };
  if (node.inputType !== "choice") return { kind: node.inputType, holds: typeof kept === "string" ? kept : "" };
  const options = Array.isArray(node.options) ? node.options : [];
  return { kind: "choice", holds: options.find((option) => option?.value === kept)?.label ?? "", options: options.map((option) => option?.label ?? "") };
}
